import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { ExecutionContext } from "../../../platform";
import type { OwnedFile } from "../domain/repositories";
import { confirmUpload, downloadLink, type FileDependencies } from "./files";

const COMPANY = randomUUID();
const ME = randomUUID();
const FILE = randomUUID();
const context = {
  companyId: COMPANY,
  actor: { kind: "user", userId: ME, role: "worker" },
  causation: null,
} as unknown as ExecutionContext;

const owned = (change: { storageKey?: string | null; status?: string } = {}) =>
  ({
    file: {
      fileId: FILE,
      submissionId: randomUUID(),
      issueId: null,
      purpose: "receipt",
      observationNo: null,
      position: 1,
      contentType: "image/jpeg",
      byteSize: 4,
      storageKey: change.storageKey ?? null,
    },
    ownerId: ME,
    jobId: randomUUID(),
    owner: { kind: "submission", status: change.status ?? "pending_review", arrivedLate: false },
  }) as unknown as OwnedFile;

/** Stands in for the store and the database, and records what was done to them in order. */
function world(options: { reads?: OwnedFile[]; copies?: boolean; head?: number[]; fails?: "inspect" | "work" | "commit"; deleteFails?: boolean } = {}) {
  const done: string[] = [];
  const reads = options.reads ?? [owned()];
  const name = (key: string) => (key.includes("/incoming/") ? "incoming" : "copy");
  let units = 0;
  const deps = {
    run: async (_context: unknown, work: (uow: unknown) => Promise<unknown>) => {
      const result = await work({ context: { companyId: COMPANY } });
      units += 1;
      if (options.fails === "commit" && units === 2) throw new Error("the commit failed");
      return result;
    },
    authority: { lockAndConfirm: async () => {} },
    jobs: {
      getJobContext: async () => ({ status: "active" }),
      lockJobForSubmission: async () => "active",
    },
    issues: { readClock: async () => new Date() },
    // An ordinary submission: its sender's to read.
    reviews: { findHeader: async () => ({ workOf: null }) },
    uploads: {
      findFile: async () => (reads.length > 1 ? reads.shift()! : reads[0]!),
      lockFile: async () => void done.push("lock"),
      markArrived: async () => {
        if (options.fails === "work") throw new Error("lock timeout");
        done.push("mark");
      },
    },
    storage: {
      copy: async () => (done.push("copy"), options.copies ?? true),
      inspect: async () => {
        if (options.fails === "inspect") throw new Error("the store fails");
        return { byteSize: 4, head: new Uint8Array(options.head ?? [0xff, 0xd8, 0xff, 0xe0]) };
      },
      delete: async (key: string) => {
        if (options.deleteFails) throw new Error("the store fails");
        done.push(`delete ${name(key)}`);
      },
    },
    logger: { warn: () => void done.push("warned") },
  } as unknown as FileDependencies;
  return { done, deps, run: () => confirmUpload(deps, context, FILE) };
}

const code = (answer: Promise<unknown>) =>
  answer.then(
    () => "stored",
    (error: { code?: string; message: string }) => error.code ?? error.message,
  );

describe("a download link", () => {
  it("is a query: it confirms no account and takes no lock", async () => {
    const w = world({ reads: [owned({ storageKey: "k" })] });
    const refuse = async () => {
      throw new Error("a lock was taken");
    };
    Object.assign(w.deps.authority, { lockAndConfirm: refuse });
    Object.assign(w.deps.uploads, { lockFile: refuse });
    Object.assign(w.deps.jobs, { lockJobForSubmission: refuse });
    Object.assign(w.deps.storage, { signDownload: async () => ({ url: "/u", expiresAt: new Date(0) }) });
    expect(await downloadLink(w.deps, context, FILE)).toEqual({ url: "/u", expiresAt: new Date(0) });
  });
});

describe("confirming an upload", () => {
  it("names the copy under the locks, then deletes the incoming object", async () => {
    const w = world();
    expect(await w.run()).toMatchObject({ fileId: FILE, arrived: true });
    expect(w.done).toEqual(["copy", "lock", "mark", "delete incoming"]);
  });

  it("writes and copies nothing for a file that has arrived, and drops a left incoming object", async () => {
    const w = world({ reads: [owned({ storageKey: "k" })] });
    expect(await w.run()).toMatchObject({ arrived: true });
    expect(w.done).toEqual(["delete incoming"]);
  });

  it("is not failed by a delete that fails", async () => {
    const w = world({ deleteFails: true });
    expect(await w.run()).toMatchObject({ fileId: FILE, arrived: true });
    expect(w.done).toEqual(["copy", "lock", "mark", "warned"]);
  });

  it("deletes its copy when another confirm won", async () => {
    const w = world({ reads: [owned(), owned({ storageKey: "k" })] });
    expect(await code(w.run())).toBe("stored");
    expect(w.done).toEqual(["copy", "lock", "delete incoming", "delete copy"]);
  });

  it("reads the row again when the incoming object has gone", async () => {
    const taken = world({ copies: false, reads: [owned(), owned({ storageKey: "k" })] });
    expect(await code(taken.run())).toBe("stored");
    const missing = world({ copies: false });
    expect(await code(missing.run())).toBe("UPLOAD_MISSING");
    expect(missing.done).toEqual(["copy"]);
  });

  it("deletes both objects for bytes that are not the declared ones", async () => {
    const w = world({ head: [1, 2, 3, 4] });
    expect(await code(w.run())).toBe("UPLOAD_MISMATCH");
    expect(w.done).toEqual(["copy", "delete incoming", "delete copy"]);
  });

  it("deletes both objects when the owner was decided between the copy and the lock", async () => {
    const w = world({ reads: [owned(), owned({ status: "approved" })] });
    expect(await code(w.run())).toBe("UPLOAD_CLOSED");
    expect(w.done).toEqual(["copy", "lock", "delete copy", "delete incoming"]);
  });

  it.each([
    ["inspect", "the store fails", ["copy", "delete copy"]],
    ["work", "lock timeout", ["copy", "lock", "delete copy"]],
  ] as const)("keeps the incoming object when %s fails", async (fails, message, expected) => {
    const w = world({ fails });
    expect(await code(w.run())).toBe(message);
    expect(w.done).toEqual(expected);
  });

  it("keeps both objects when the commit fails: the row may name the copy", async () => {
    const w = world({ fails: "commit" });
    expect(await code(w.run())).toBe("the commit failed");
    expect(w.done).toEqual(["copy", "lock", "mark"]);
  });
});
