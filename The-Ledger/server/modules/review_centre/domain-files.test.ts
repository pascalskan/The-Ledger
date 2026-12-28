import { describe, expect, it } from "vitest";
import { assertUploadOpen, isDeclaredContent, type FileOwnerState } from "./domain/files";
import { RESOLVED_ISSUE_OPEN_MS, type IssueState } from "./domain/issue";

const NOW = new Date("2026-03-09T12:00:00Z");

const submission = (status: string, arrivedLate = false): FileOwnerState => ({ kind: "submission", status, arrivedLate });
const issue = (change: Partial<IssueState> = {}): FileOwnerState => ({
  kind: "issue",
  issue: { status: "open", acknowledgedAt: null, inProgressAt: null, resolvedAt: null, closedAt: null, ...change },
});
const resolved = (ago: number) => issue({ status: "resolved", resolvedAt: new Date(NOW.getTime() - ago) });

const answer = (owner: FileOwnerState, jobStatus: string) => {
  try {
    assertUploadOpen(owner, jobStatus, NOW);
    return "open";
  } catch (error) {
    return (error as { code: string }).code;
  }
};

describe("whether a file may still arrive", () => {
  it.each(["approved", "rejected", "withdrawn"])("not for a %s submission, whatever the job", (status) => {
    expect([answer(submission(status), "active"), answer(submission(status, true), "closed")]).toEqual([
      "UPLOAD_CLOSED",
      "UPLOAD_CLOSED",
    ]);
  });

  it("for a problem until it reads as closed: resolved for 7 days and no longer", () => {
    expect(answer(issue(), "active")).toBe("open");
    expect(answer(resolved(RESOLVED_ISSUE_OPEN_MS), "active")).toBe("open");
    expect(answer(resolved(RESOLVED_ISSUE_OPEN_MS + 1), "active")).toBe("UPLOAD_CLOSED");
    expect(answer(issue({ status: "closed", closedAt: NOW }), "active")).toBe("UPLOAD_CLOSED");
  });

  it.each(["closed", "cancelled"])("on a %s job only for a late cost", (jobStatus) => {
    expect(answer(submission("pending_review", true), jobStatus)).toBe("open");
    expect(answer(submission("pending_review"), jobStatus)).toBe("JOB_NOT_OPEN");
    expect(answer(issue(), jobStatus)).toBe("JOB_NOT_OPEN");
  });

  it.each(["scheduled", "active", "pending_closure"])("on a %s job for any pending item", (jobStatus) => {
    expect([answer(submission("pending_review"), jobStatus), answer(issue(), jobStatus)]).toEqual(["open", "open"]);
  });
});

describe("what arrived", () => {
  const found = (head: number[], byteSize = 100) => ({ byteSize, head: new Uint8Array(head) });
  const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const JPEG = [0xff, 0xd8, 0xff, 0xe0];
  const PDF = [...Buffer.from("%PDF-1.7")];

  it.each([
    ["image/jpeg", JPEG],
    ["image/png", PNG],
    ["application/pdf", PDF],
  ])("takes %s by its leading bytes and its declared size", (type, head) => {
    expect(isDeclaredContent(type, 100, found(head))).toBe(true);
    expect(isDeclaredContent(type, 101, found(head))).toBe(false);
    expect(isDeclaredContent(type, 100, found(head.slice(0, 2)))).toBe(false);
  });

  it("refuses the bytes of another type, and a type that is not listed", () => {
    expect(isDeclaredContent("image/jpeg", 100, found(PNG))).toBe(false);
    expect(isDeclaredContent("application/pdf", 100, found(JPEG))).toBe(false);
    expect(isDeclaredContent("image/gif", 100, found([...Buffer.from("GIF89a")]))).toBe(false);
  });
});
