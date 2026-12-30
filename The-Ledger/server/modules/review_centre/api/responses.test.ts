import type { Response } from "express";
import { describe, expect, it } from "vitest";
import { fileRef, sendOne, sendPage, summary } from "./responses";

// Every body passes its strict schema on the way out.

function answered() {
  const sent: { status?: number; body?: unknown } = {};
  const res = {
    status: (status: number) => ((sent.status = status), res),
    json: (body: unknown) => ((sent.body = body), res),
  } as unknown as Response;
  return { res, sent };
}

const person = { userId: "u", displayName: "Ada", archived: false };
const entry = {
  submissionId: "s", type: "expense", job: { jobId: "j", title: "Clean" }, submitter: person, enteredFor: null, isDirect: false,
  submittedAt: new Date("2026-03-02T08:00:00Z"), status: "pending_review", requiresCeo: false, arrivedLate: false,
  opened: false, isCorrection: false, decidedAt: null, decidedBy: null,
};

describe("the shared shapes", () => {
  it("writes times as text", () => {
    const { res, sent } = answered();
    sendOne(res, summary, entry, 201);
    expect(sent).toEqual({ status: 201, body: { data: { ...entry, submittedAt: "2026-03-02T08:00:00.000Z" } } });
  });

  it("fails on a key that is not listed, in one body or a page", () => {
    const file = {
      fileId: "f", purpose: "receipt", position: 1, observationNo: null, contentType: "image/png", byteSize: 1,
      arrived: false,
    };
    const { res, sent } = answered();
    expect(() => sendOne(res, fileRef, { ...file, storageKey: "k" })).toThrow("does not fit");
    expect(() => sendPage(res, summary, { data: [{ ...entry, rate: "1.00" }], pagination: {} })).toThrow("does not fit");
    sendPage(res, fileRef, { data: [file], pagination: { nextCursor: null } });
    expect(sent.body).toEqual({ data: [file], pagination: { nextCursor: null } });
  });
});
