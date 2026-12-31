import { describe, expect, it } from "vitest";
import { may, rolesFor, type Act } from "./domain/access-policy";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";
import { CREDENTIAL_FIELDS, holdsCredentialField } from "./domain/credentials";
import { correctionNotice, correctionRequired, differs, sameSentValue, type Held, type SentValue } from "./domain/differs";
import { heldAfterAnswer, heldFromAccepted, typedByHand, type HeldRecord, type SentAttempt } from "./domain/held";

const value: SentValue = { voided: false, amount: "10.50", entryDate: "2026-03-02", category: "travel" };
const held: Held = { state: "present", amount: "10.5", entryDate: "2026-03-02", category: "travel" };
const nothing: Held = { state: "nothing", amount: null, entryDate: null, category: null };

describe("differs", () => {
  it("compares amount, entry date and category, as decimal text", () => {
    expect(differs(value, held)).toBe(false);
    expect(differs({ ...value, amount: "10.51" }, held)).toBe(true);
    expect(differs({ ...value, amount: "12345678901234567890.01" }, { ...held, amount: "12345678901234567890.02" })).toBe(true);
    expect(differs({ ...value, entryDate: "2026-03-03" }, held)).toBe(true);
    expect(differs({ ...value, category: "other" }, held)).toBe(true);
  });
  it("a record that is not voided differs unless it is held as present", () => {
    expect(differs(value, nothing)).toBe(true);
    expect(differs(value, { ...held, state: "removed" })).toBe(true);
  });
  it("a voided record differs only while the books hold it", () => {
    const voided = { ...value, voided: true };
    expect(differs(voided, held)).toBe(true);
    expect(differs(voided, { ...held, state: "removed" })).toBe(false);
    expect(differs(voided, nothing)).toBe(false);
  });
  it("tells one sent value from another", () => {
    expect(sameSentValue(value, { ...value, amount: "10.500" })).toBe(true);
    expect(sameSentValue(value, { ...value, voided: true })).toBe(false);
  });
});

describe("correctionRequired and what is written about it", () => {
  const changed = { ...value, amount: "11.00" };
  it("needs the books to hold something", () => {
    expect(correctionRequired(changed, held)).toBe(true);
    expect(correctionRequired(changed, { ...held, state: "removed" })).toBe(true);
    expect(correctionRequired(changed, nothing)).toBe(false);
    expect(correctionRequired(value, held)).toBe(false);
  });
  it("reports each new correction once and closes when nothing differs", () => {
    expect(correctionNotice(changed, held, "c1", null)).toBe("report");
    expect(correctionNotice(changed, held, "c1", "c1")).toBe("none");
    expect(correctionNotice(changed, held, "c2", "c1")).toBe("report");
    expect(correctionNotice(value, held, "c2", "c1")).toBe("close");
    expect(correctionNotice(value, held, "c2", null)).toBe("none");
    expect(correctionNotice(changed, nothing, "c2", "c1")).toBe("none");
  });
});

const prior: HeldRecord = {
  ...held,
  sequence: 0,
  attemptId: "a1",
  externalId: "X1",
  confirmedHow: "provider",
  confirmedBy: null,
  confirmedAt: "2026-03-02T00:00:00Z",
};
const attempt: SentAttempt = {
  attemptId: "a2",
  operation: "update",
  amount: "11.00",
  entryDate: "2026-03-02",
  category: "travel",
  sequence: 1,
  externalId: null,
  prior,
};
const clearedIds = { state: "nothing", amount: null, attemptId: null, externalId: null, confirmedHow: "by_hand" };

describe("what is held", () => {
  const current = { answer: "current", current: value, sequence: 3, externalId: null } as const;
  it("after an accepted create without an id: no id, not the voided entry's", () => {
    const create = { ...attempt, operation: "create" as const };
    expect(heldFromAccepted(create, { ...prior, state: "removed" }).externalId).toBeNull();
  });
  it("after an accepted send: the attempt's values, keeping the id when none came", () => {
    expect(heldFromAccepted(attempt, prior)).toMatchObject({
      state: "present", amount: "11.00", sequence: 1, attemptId: "a2", externalId: "X1", confirmedHow: "provider",
    });
    expect(heldFromAccepted({ ...attempt, externalId: "X2" }, prior).externalId).toBe("X2");
    expect(heldFromAccepted({ ...attempt, operation: "void" }, prior)).toMatchObject({ state: "removed", amount: "0.00" });
  });
  it("answer attempt: by hand, an update keeping the id of prior and a create not", () => {
    expect(heldAfterAnswer({ answer: "attempt", attempt, externalId: null }, prior)).toMatchObject({
      amount: "11.00", externalId: "X1", attemptId: "a2", confirmedHow: "by_hand",
    });
    expect(heldAfterAnswer({ answer: "attempt", attempt: { ...attempt, operation: "create" }, externalId: null }, prior).externalId).toBeNull();
  });
  it("answer attempt takes a given id", () => {
    expect(heldAfterAnswer({ answer: "attempt", attempt, externalId: "T1" }, prior)).toMatchObject({
      externalId: "T1", attemptId: "a2",
    });
  });
  it("answer current with another id than the kept one names no attempt", () => {
    expect(heldAfterAnswer({ ...current, externalId: "T9" }, prior)).toMatchObject({ externalId: "T9", attemptId: null });
    expect(heldAfterAnswer({ ...current, externalId: "X1" }, prior)).toMatchObject({ externalId: "X1", attemptId: "a1" });
    expect(heldAfterAnswer({ ...current, externalId: "T9" }, { ...prior, externalId: null }).attemptId).toBe("a1");
  });
  it("answer unchanged restores prior, how it was confirmed included", () => {
    expect(heldAfterAnswer({ answer: "unchanged", attempt }, prior)).toEqual(prior);
  });
  it("answer nothing clears the ids", () => {
    expect(heldAfterAnswer({ answer: "nothing" }, prior)).toMatchObject(clearedIds);
  });
  const empty: HeldRecord = { ...prior, ...nothing, sequence: null, attemptId: null, externalId: null };
  it("answer current: the record's values, keeping the ids of the entry held", () => {
    expect(heldAfterAnswer(current, prior)).toMatchObject({
      state: "present", amount: "10.50", sequence: 3, attemptId: "a1", externalId: "X1", confirmedHow: "by_hand",
    });
  });
  it("answer current on a row holding nothing takes only the id given", () => {
    expect(heldAfterAnswer(current, empty)).toMatchObject({ attemptId: null, externalId: null });
    expect(heldAfterAnswer({ ...current, externalId: "T9" }, empty).externalId).toBe("T9");
    expect(typedByHand(heldAfterAnswer(current, empty))).toBe(true);
    expect(typedByHand(heldAfterAnswer(current, prior))).toBe(false);
  });
  it("answer current on a removed entry that is there again does not keep the removed one's id", () => {
    expect(heldAfterAnswer(current, { ...prior, state: "removed" })).toMatchObject({ attemptId: null, externalId: null });
  });
  it("answer current on a voided record: removed, or nothing if nothing was held", () => {
    const voided = { ...current, current: { ...value, voided: true } };
    expect(heldAfterAnswer(voided, prior)).toMatchObject({ state: "removed", amount: "0.00", externalId: "X1" });
    expect(heldAfterAnswer(voided, empty)).toMatchObject(clearedIds);
  });
});

describe("who may act", () => {
  const acts: Act[] = ["readAccounting", "changeSettings", "switchProvider", "sendRecords", "recordHeld", "excludeRecords"];
  it.each(acts)("%s: the CEO alone", (act) => {
    expect(rolesFor(act)).toEqual(["ceo"]);
    expect(may("ceo", act)).toBe(true);
    for (const role of ["pm", "worker", "client", ""]) expect(may(role, act)).toBe(false);
  });
});

describe("the catalogues", () => {
  it("lists the audit types of §8", () => {
    expect(Object.values(AUDIT_CATALOGUE).map((entry) => `${entry.type} ${entry.jobRequired}`)).toEqual([
      "accounting_provider_enabled false",
      "accounting_provider_disabled false",
      "accounting_provider_default_changed false",
      "accounting_settings_updated false",
      "accounting_sync_requested false",
      "accounting_sync_request_ended false",
      "accounting_sync_queued true",
      "accounting_sync_queue_changed true",
      "accounting_sync_started true",
      "accounting_sync_succeeded true",
      "accounting_sync_failed true",
      "accounting_sync_outcome_unknown true",
      "accounting_sync_late_answer true",
      "accounting_sync_blocked true",
      "accounting_sync_recorded_by_hand true",
      "accounting_sync_retry_queued true",
      "accounting_sync_excluded true",
      "accounting_sync_included true",
      "accounting_sync_correction_required true",
      "accounting_sync_correction_succeeded true",
      "accounting_sync_correction_failed true",
    ]);
  });
  it("lists the events of §7", () => {
    expect(Object.values(EVENT_CATALOGUE).map((entry) => `${entry.type} ${entry.jobRequired}`)).toEqual([
      "AccountingSyncRequested false",
      "AccountingSyncSucceeded true",
      "AccountingSyncFailed true",
      "AccountingSyncRetryQueued true",
    ]);
  });
});

describe("credential fields", () => {
  it.each(CREDENTIAL_FIELDS)("%s, in any case, with underscores, nested", (name) => {
    expect(holdsCredentialField({ [name]: "x" })).toBe(true);
    expect(holdsCredentialField({ a: [{ b: { [name.toUpperCase().split("").join("_")]: 1 } }] })).toBe(true);
  });
  it("does not take another name for one", () => {
    expect(holdsCredentialField({ itemKey: "a", tokens: 1, list: ["password"], note: null })).toBe(false);
    expect(holdsCredentialField("password")).toBe(false);
  });
});
