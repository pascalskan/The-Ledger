import { describe, expect, it } from "vitest";
import { assertBreakWithin, assertWithinCeiling, canCorrect, lineageOf, type Lineage, type ShiftSubmission } from "./domain/correction";
import type { SubmissionStatus, SubmissionType } from "./domain/codes";
import { fillCarried } from "./domain/files";
import { expenseFingerprint } from "./domain/intake";
import type { NewFile, StoredFile } from "./domain/repositories";

// The rules of a correction (§4.5, §4.13) with no store.

const refusal = (work: () => unknown) => {
  try {
    work();
    return null;
  } catch (error) {
    const e = error as { code: string; details?: unknown };
    return [e.code, e.details];
  }
};

describe("the ceiling of a correction's hours (D-33)", () => {
  it("takes 16 hours, or the shift's own time when that is longer, and not a second more", () => {
    expect(refusal(() => assertWithinCeiling(57_600, 100))).toBeNull();
    expect(refusal(() => assertWithinCeiling(57_601, 100))).toEqual(["HOURS_ABOVE_LIMIT", { maxSeconds: 57_600 }]);
    expect(refusal(() => assertWithinCeiling(70_000, 70_000))).toBeNull();
    expect(refusal(() => assertWithinCeiling(70_001, 70_000))).toEqual(["HOURS_ABOVE_LIMIT", { maxSeconds: 70_000 }]);
  });
});

describe("the break of a correction", () => {
  const refusedAt = (breakMinutes: number, hours: number) =>
    refusal(() => assertBreakWithin(breakMinutes, new Date(0), new Date(hours * 3_600_000)));

  it("is shorter than 16 hours, or than a longer shift from start to end", () => {
    expect(refusedAt(959, 1)).toBeNull();
    expect(refusedAt(960, 1)).not.toBeNull();
    expect(refusedAt(1199, 20)).toBeNull();
    expect(refusedAt(1200, 20)).not.toBeNull();
    expect(refusedAt(2_000_000_000, 1)).not.toBeNull();
  });
});

const of = (submissionId: string, status: SubmissionStatus): ShiftSubmission => ({ submissionId, status });

describe("a shift's submissions", () => {
  it("are live with one pending or approved, and name the latest rejected and the latest", () => {
    expect(lineageOf([])).toEqual({ live: false, latestRejected: null, latest: null });
    expect(lineageOf([of("c", "withdrawn"), of("b", "rejected"), of("a", "rejected")])).toEqual({
      live: false, latestRejected: "b", latest: of("c", "withdrawn"),
    });
    for (const status of ["pending_review", "approved"] as const) {
      expect(lineageOf([of("b", status), of("a", "rejected")]).live).toBe(true);
    }
  });
});

describe("canCorrect", () => {
  const can = (
    type: SubmissionType,
    status: SubmissionStatus,
    lineage: Lineage | null,
    { jobStatus = "active", corrected = false, submissionId = "a", ownWork = true } = {},
  ) => canCorrect({ submissionId, type, status, isDirect: false }, { ownWork, jobStatus, lineage, corrected });

  it("holds of a rejected cost with no counting correction, on a finished job too", () => {
    for (const jobStatus of ["scheduled", "active", "closed", "cancelled"]) {
      expect(can("expense", "rejected", null, { jobStatus })).toBe(true);
    }
    expect(can("expense", "rejected", null, { corrected: true })).toBe(false);
    for (const status of ["pending_review", "approved", "withdrawn"] as const) {
      expect(can("expense", status, null)).toBe(false);
    }
  });

  it("holds of nothing that is another's work", () => {
    expect(can("expense", "rejected", null, { ownWork: false })).toBe(false);
  });

  it.each(["timesheet", "report"] as const)("holds of a %s only for the row that would be replaced", (type) => {
    const rejected = lineageOf([of("b", "withdrawn"), of("a", "rejected")]);
    expect(can(type, "rejected", rejected)).toBe(true);
    expect(can(type, "withdrawn", rejected, { submissionId: "b" })).toBe(false);
    expect(can(type, "withdrawn", lineageOf([of("b", "withdrawn")]), { submissionId: "b" })).toBe(true);
    expect(can(type, "rejected", lineageOf([of("b", "pending_review"), of("a", "rejected")]))).toBe(false);
    for (const jobStatus of ["draft", "closed", "cancelled"]) {
      expect(can(type, "rejected", rejected, { jobStatus })).toBe(false);
    }
  });
});

const declared = (change: Partial<NewFile> = {}): NewFile => ({
  fileId: "n", purpose: "receipt", observationNo: null, position: 1, contentType: "", byteSize: 0,
  copiedFromFileId: "s", storageKey: null, uploadedAt: null, ...change,
});
const source = (change: Partial<StoredFile> = {}): StoredFile => ({
  ...declared({ fileId: "s", contentType: "image/png", byteSize: 7, copiedFromFileId: null }),
  storageKey: "key", uploadedAt: new Date("2026-03-02T08:00:00Z"), submissionId: "p", issueId: null,
  uploadedBy: "w", createdAt: new Date("2026-03-02T08:00:00Z"), ...change,
});

describe("carried files", () => {
  it("take the source's type, size and object, and leave a new file as declared", () => {
    const fresh = declared({ fileId: "f", copiedFromFileId: null, contentType: "image/jpeg", byteSize: 3 });
    expect(fillCarried([declared(), fresh], [source()])).toEqual([
      declared({ contentType: "image/png", byteSize: 7, storageKey: "key", uploadedAt: source().uploadedAt }),
      fresh,
    ]);
  });

  it.each<[string, readonly StoredFile[]]>([
    ["no such file", []],
    ["a file that never arrived", [source({ storageKey: null, uploadedAt: null })]],
    ["a file of another purpose", [source({ purpose: "report_photo" })]],
  ])("refuse %s", (_name, sources) => {
    expect(fillCarried([declared()], sources)).toBeNull();
  });

  it("are compared by their source alone, so that a repeat equals its stored row", () => {
    const of = (files: NewFile[]) =>
      expenseFingerprint({
        jobId: "j", rejectedSubmissionRef: "p", amount: "1.00", currency: "GBP", category: "travel",
        dateIncurred: "2026-03-02", description: "d", billableToClient: false, sourceIssueId: null, files,
      });
    expect(of([declared()])).toBe(of([declared({ contentType: "image/png", byteSize: 7 })]));
    expect(of([declared()])).not.toBe(of([declared({ copiedFromFileId: "other" })]));
  });
});
