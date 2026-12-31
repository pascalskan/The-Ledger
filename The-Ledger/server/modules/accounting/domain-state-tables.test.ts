import { describe, expect, it } from "vitest";
import type { Held, SentValue } from "./domain/differs";
import {
  decide,
  displayStatus,
  isUnsettled,
  lateAnswer,
  leaseOutcome,
  mayMoveProvider,
  recordOutcome,
  stateName,
  type Change,
  type Decision,
  type Late,
  type Recorded,
  type RowFacts,
  type StateName,
  type Trigger,
  wasRefused,
} from "./domain/state-machine";

// Every cell of the tables of Phase 6 §4.3, named by trigger and state. The expected values are the
// table of effects written out again here.

const value = (amount = "10.00", over: Partial<SentValue> = {}): SentValue => ({
  voided: false,
  amount,
  entryDate: "2026-03-02",
  category: "travel",
  ...over,
});
const nothing: Held = { state: "nothing", amount: null, entryDate: null, category: null };
const holding = (amount = "10.00"): Held => ({
  state: "present",
  amount,
  entryDate: "2026-03-02",
  category: "travel",
});
const removed: Held = { ...holding("0.00"), state: "removed" };

const base: RowFacts = {
  status: "pending",
  failureCode: null,
  needsCheck: false,
  unsettled: false,
  excluded: false,
  attemptCount: 0,
  held: nothing,
  current: value("12.00"),
  neverAttempted: false,
  approvedOn: "2026-03-02",
  sendFrom: "2026-03-01",
};
const make = (over: Partial<RowFacts> = {}): RowFacts => ({ ...base, ...over });

const STATES = ["P", "S", "Y", "F", "M", "K", "C", "U", "X"] as const;

/** A typical row of each state. */
const ROWS: Record<StateName, RowFacts> = {
  P: make({ neverAttempted: true }),
  S: make({ status: "syncing" }),
  Y: make({ status: "synced", held: holding("12.00") }),
  F: make({ status: "failed", failureCode: "duplicate", attemptCount: 2 }),
  M: make({ status: "needs_attention", failureCode: "max_retries", attemptCount: 5 }),
  K: make({ status: "needs_attention", failureCode: "cannot_correct", held: holding() }),
  C: make({ status: "needs_attention", failureCode: "late_answer", needsCheck: true, held: holding() }),
  U: make({ status: "needs_attention", failureCode: "outcome_unknown", unsettled: true }),
  X: make({ status: "not_needed", neverAttempted: true, current: value("12.00", { voided: true }) }),
};

const kept = (row: RowFacts): Change => ({
  status: row.status,
  request: "kept",
  queuedAt: "kept",
  nextAttempt: "kept",
  attemptCount: row.attemptCount,
  failureCode: row.failureCode,
  needsCheck: row.needsCheck,
  excluded: row.excluded,
  provider: "kept",
  checkAttempt: "kept",
});
const clear = { nextAttempt: "cleared", attemptCount: 0, failureCode: null } as const;
const fresh = (row: RowFacts): Change => ({ ...kept(row), ...clear, status: "pending", request: "cleared", queuedAt: "now" });
const again = (row: RowFacts): Change => ({ ...kept(row), ...clear, status: "pending" });
const done = (row: RowFacts, held: Held = row.held): Change => ({
  ...kept(row),
  ...clear,
  status: held.state === "nothing" ? "not_needed" : "synced",
  request: "cleared",
});

type Cell = "keep" | "n/a" | ((row: RowFacts) => Change) | `✗${string}`;
/** A change that leaves a row holding nothing and free to move takes it to the default provider. */
const placed = (change: Change, held: Held): Change =>
  held.state === "nothing" &&
  change.status !== "syncing" &&
  !change.needsCheck &&
  change.failureCode !== "outcome_unknown"
    ? { ...change, provider: "default" }
    : change;
const MOVING: readonly Trigger["type"][] = ["sweep", "claim", "new_default", "answer"];

const expected = (cell: Cell, row: RowFacts, trigger: Trigger): Decision => {
  if (cell === "keep") return { kind: "keep" };
  if (cell === "n/a") return { kind: "not_applicable" };
  if (typeof cell === "function") {
    const held = trigger.type === "answer" ? trigger.held : row.held;
    const change = cell(row);
    const namesAttempt = trigger.type === "answer" && (trigger.answer === "attempt" || trigger.answer === "unchanged");
    if (namesAttempt && held.state !== "nothing") return { kind: "change", change: { ...change, provider: "attempt" } };
    return { kind: "change", change: MOVING.includes(trigger.type) ? placed(change, held) : change };
  }
  return { kind: "refused", code: cell.slice(1) } as Decision;
};

/** One row of the trigger table: the cells in the order P S Y F M K C U X. */
function tableRow(
  name: string,
  cells: readonly [Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell],
  trigger: Trigger | ((row: RowFacts) => Trigger),
  adjust: (row: RowFacts) => RowFacts = (row) => row,
) {
  describe(name, () => {
    it.each(STATES.map((state, index) => [state, cells[index]!] as const))("%s", (state, cell) => {
      const row = adjust(ROWS[state]);
      const given = typeof trigger === "function" ? trigger(row) : trigger;
      const got = decide(row, given);
      const shape = got.kind === "change" ? { kind: got.kind, change: got.change } : got;
      expect(shape).toEqual(expected(cell, row, given));
    });
  });
}

describe("the state of a row", () => {
  it.each(STATES)("%s", (state) => expect(stateName(ROWS[state])).toBe(state));
  it("is S while syncing, flagged or not", () => expect(stateName(make({ status: "syncing", needsCheck: true }))).toBe("S"));
  it("is U when unsettled and flagged", () => expect(stateName({ ...ROWS.U, needsCheck: true })).toBe("U"));
});

tableRow(
  "Sweep, same sent value",
  ["keep", "keep", "keep", "keep", "keep", "keep", "keep", "keep", "keep"],
  (row) => ({ type: "sweep", previous: { ...row.current, amount: `${row.current.amount}0` } }),
);

// A new value that differs from what is held; X is a voided row that an adjustment reinstated.
tableRow(
  "Sweep, new value that differs",
  ["keep", "keep", fresh, again, fresh, fresh, "keep", "keep", fresh],
  { type: "sweep", previous: value("1.00") },
  (row) => ({ ...row, current: value("20.00") }),
);

tableRow(
  "Sweep, new value, nothing differs",
  [done, "keep", "keep", done, done, done, "keep", "keep", "keep"],
  { type: "sweep", previous: value("1.00") },
  (row) => ({ ...row, current: row.held.state === "nothing" ? value("9.00", { voided: true }) : value(row.held.amount!) }),
);

describe("Sweep never reopens a never-attempted row before send_from", () => {
  it.each(["P", "X"] as const)("%s", (state) => {
    const row = { ...ROWS[state], current: value("20.00"), sendFrom: "2026-04-01" };
    expect(decide(row, { type: "sweep", previous: value("1.00") })).toEqual({ kind: "keep" });
  });
});

const claim = { type: "claim", canUpdate: true, canVoid: true, typedByHand: false } as const;
const sendingRow = (row: RowFacts): Change => ({ ...kept(row), status: "syncing", nextAttempt: "cleared", failureCode: null });
const cannotRow = (row: RowFacts): Change => ({
  ...kept(row),
  status: "needs_attention",
  nextAttempt: "cleared",
  failureCode: "cannot_correct",
});

tableRow("Claim", [sendingRow, "n/a", "n/a", sendingRow, "n/a", "n/a", "n/a", "n/a", "n/a"], claim);

describe("Claim: S, K or done", () => {
  const present = make({ held: holding("10.00"), current: value("12.00") });
  const voided = make({ held: holding("10.00"), current: value("10.00", { voided: true }) });
  it.each(["P", "F"] as const)("%s: done when nothing differs", (state) => {
    const row = { ...ROWS[state], held: holding("12.00") };
    expect(decide(row, claim)).toEqual({ kind: "change", change: done(row) });
  });
  it.each([
    ["create", make()],
    ["create", make({ held: removed })],
    ["update", present],
    ["void", voided],
  ] as const)("sends a %s", (operation, row) => {
    expect(decide(row, claim)).toEqual({ kind: "change", change: sendingRow(row), operation });
  });
  it.each([
    ["an adapter without update", present, { ...claim, canUpdate: false }],
    ["an adapter without void", voided, { ...claim, canVoid: false }],
    ["an update of a typed entry", present, { ...claim, typedByHand: true }],
    ["a void of a typed entry", voided, { ...claim, typedByHand: true }],
  ] as const)("K: %s", (_, row, trigger) => {
    expect(decide(row, trigger)).toEqual({ kind: "change", change: cannotRow(row) });
  });
  it("creates with an adapter that can neither update nor void", () => {
    expect(decide(make(), { ...claim, canUpdate: false, canVoid: false })).toMatchObject({ operation: "create" });
  });
  it("leaves an excluded and a flagged row", () => {
    expect(decide(make({ excluded: true }), claim)).toEqual({ kind: "not_applicable" });
    expect(decide(make({ needsCheck: true, status: "needs_attention" }), claim)).toEqual({ kind: "not_applicable" });
  });
});

describe("Lease passed", () => {
  it("S, not called: not_made", () => expect(leaseOutcome(false)).toBe("not_made"));
  it("S, called: unknown", () => expect(leaseOutcome(true)).toBe("unknown"));
  it.each(STATES.filter((state) => state !== "S" && state !== "U"))("— only S: %s", (state) => {
    expect(recordOutcome(ROWS[state], outcome("unknown"))).toEqual({ kind: "not_applicable" });
  });
});

const moved = (row: RowFacts): Change => ({ ...fresh(row), provider: "default" });
const providerOnly = (row: RowFacts): Change => ({ ...kept(row), provider: "default" });

// K and C hold something in the plan's cell; here K and C are rows that do.
tableRow(
  "New default, row holds nothing",
  [moved, "keep", "keep", moved, moved, "keep", "keep", "keep", providerOnly],
  { type: "new_default" },
);
describe("New default", () => {
  it("leaves a flagged row that holds nothing", () => {
    expect(decide({ ...ROWS.C, held: nothing }, { type: "new_default" })).toEqual({ kind: "keep" });
  });
  it("says which rows may move", () => {
    expect(STATES.filter((state) => mayMoveProvider(ROWS[state]))).toEqual(["P", "F", "M", "X"]);
  });
});

tableRow(
  "Any provider change, row holds something",
  ["keep", "keep", "keep", "keep", "keep", "keep", "keep", "keep", "keep"],
  { type: "new_default" },
  (row) => ({ ...row, held: holding() }),
);

const shut = (row: RowFacts): Change => ({
  ...kept(row),
  ...clear,
  status: "not_needed",
  request: "cleared",
  failureCode: "before_send_from",
});
tableRow(
  "sendFrom later, never attempted, holds nothing",
  [shut, "keep", "keep", "keep", "keep", "keep", "keep", "keep", "keep"],
  { type: "send_from_later" },
  (row) => ({ ...row, sendFrom: "2026-04-01" }),
);

// The plan's "sendFrom earlier" is seen by the sweep: an X row that differs and is no longer shut out.
describe("an X row that holds nothing, is not shut out and differs", () => {
  const reinstated = { ...ROWS.X, current: value("12.00") };
  const reopened = { kind: "change", change: { ...fresh(reinstated), provider: "default" } };
  it.each([null, "before_send_from"])("is fresh at any sweep, new value or not (code %s)", (failureCode) => {
    const row = { ...reinstated, failureCode };
    const want = { kind: "change", change: { ...fresh(row), provider: "default" } };
    expect(decide(row, { type: "sweep", previous: row.current })).toEqual(want);
    expect(decide(row, { type: "sweep", previous: value("1.00") })).toEqual(want);
  });
  it("stays while shut out, and reopens once send_from is earlier", () => {
    const row = { ...reinstated, sendFrom: "2026-04-01" };
    expect(decide(row, { type: "sweep", previous: row.current })).toEqual({ kind: "keep" });
    expect(decide(reinstated, { type: "sweep", previous: reinstated.current })).toEqual(reopened);
  });
  it("loses before_send_from once it is not shut out and nothing differs", () => {
    const row = { ...ROWS.X, failureCode: "before_send_from" };
    expect(decide(row, { type: "sweep", previous: row.current })).toEqual({
      kind: "change",
      change: { ...done(row), provider: "default" },
    });
    expect(decide({ ...row, sendFrom: "2026-04-01" }, { type: "sweep", previous: row.current })).toEqual({
      kind: "keep",
    });
  });
});

describe("where the decision says the row goes", () => {
  const change = (row: RowFacts, trigger: Trigger) => {
    const got = decide(row, trigger);
    return got.kind === "change" ? got.change.provider : got.kind;
  };
  const answer = (answered: "attempt" | "unchanged", held: Held): Trigger => ({
    type: "answer",
    answer: answered,
    held,
    operation: "update",
    priorSuperseded: false,
    refusedSend: false,
  });
  it("to the attempt's, when `attempt` or `unchanged` leaves something held", () => {
    expect(change(ROWS.U, answer("attempt", holding("11.00")))).toBe("attempt");
    expect(change(ROWS.C, answer("unchanged", holding("12.00")))).toBe("attempt");
    expect(change(ROWS.U, answer("attempt", removed))).toBe("attempt");
  });
  it("to the default, when it then holds nothing and may move", () => {
    expect(change(ROWS.U, answer("unchanged", nothing))).toBe("default");
    expect(change(ROWS.Y, { type: "answer", answer: "nothing", held: nothing })).toBe("default");
  });
  it("nowhere else, while something is held", () => {
    expect(change(ROWS.Y, { type: "answer", answer: "current", held: holding("12.00") })).toBe("kept");
    expect(change(ROWS.K, { type: "retry" })).toBe("kept");
  });
  it("to the default after an outcome that frees the row, and not while it may have arrived", () => {
    const to = (of: Recorded["outcome"], row: RowFacts = make({ status: "syncing" })) => {
      const got = recordOutcome(row, outcome(of));
      return got.kind === "change" ? got.change.provider : got.kind;
    };
    expect([to("refused"), to("not_reached"), to("not_made")]).toEqual(["default", "default", "default"]);
    expect([to("unknown"), to("accepted"), to("refused", make({ status: "syncing", needsCheck: true }))]).toEqual([
      "kept",
      "kept",
      "kept",
    ]);
  });
});

const asked = (row: RowFacts): Change => ({ ...kept(row), request: "new" });
const notWaiting = "✗NOT_WAITING";
tableRow(
  "Ask to send this record",
  [asked, notWaiting, notWaiting, notWaiting, notWaiting, notWaiting, notWaiting, notWaiting, notWaiting],
  { type: "ask" },
);
tableRow(
  "Ask to send, excluded",
  [notWaiting, notWaiting, notWaiting, notWaiting, notWaiting, notWaiting, notWaiting, notWaiting, notWaiting],
  { type: "ask" },
  (row) => ({ ...row, excluded: true }),
);

const retried = (row: RowFacts): Change => ({ ...again(row), request: "new" });
tableRow(
  "Retry",
  ["keep", "✗NOT_RETRYABLE", "✗NOT_RETRYABLE", retried, retried, retried, "✗SETTLE_FIRST", "✗SETTLE_FIRST", "✗NOT_RETRYABLE"],
  { type: "retry" },
);
const isExcluded = "✗EXCLUDED";
tableRow(
  "Retry, excluded",
  [isExcluded, isExcluded, isExcluded, isExcluded, isExcluded, isExcluded, isExcluded, isExcluded, isExcluded],
  { type: "retry" },
  (row) => ({ ...row, excluded: true }),
);

const flagOn = (row: RowFacts): Change => ({ ...kept(row), excluded: true, request: "cleared" });
tableRow(
  "Do not send",
  [flagOn, "✗SENDING", flagOn, flagOn, flagOn, flagOn, "✗SETTLE_FIRST", "✗SETTLE_FIRST", flagOn],
  { type: "exclude" },
);

const flagOff = (row: RowFacts): Change => ({ ...kept(row), excluded: false, queuedAt: "now" });
tableRow(
  "Undo do not send",
  [flagOff, "keep", flagOff, flagOff, flagOff, flagOff, flagOff, "keep", flagOff],
  { type: "include" },
  // S and U cannot be excluded ("— not excluded").
  (row) => ({ ...row, excluded: row.status !== "syncing" && !row.unsettled }),
);

// ---- answers --------------------------------------------------------------------------------------

const settle = { needsCheck: false, checkAttempt: "cleared" } as const;
const answerFresh = (row: RowFacts): Change => ({ ...fresh(row), ...settle });
const answerDone =
  (held: Held) =>
  (row: RowFacts): Change => ({ ...done(row, held), ...settle });
const notUnsettled = "✗NOT_UNSETTLED";
const sending = "✗SENDING";

const attemptAnswer = (held: Held, operation: "create" | "update" | "void" = "update"): Trigger => ({
  type: "answer",
  answer: "attempt",
  held,
  operation,
  priorSuperseded: false,
  refusedSend: false,
});

tableRow(
  "Answer attempt, record then differs",
  [notUnsettled, sending, notUnsettled, notUnsettled, notUnsettled, notUnsettled, answerFresh, answerFresh, notUnsettled],
  attemptAnswer(holding("11.00")),
);
tableRow(
  "Answer attempt, nothing differs",
  [
    notUnsettled, sending, notUnsettled, notUnsettled, notUnsettled, notUnsettled,
    answerDone(holding("12.00")), answerDone(holding("12.00")), notUnsettled,
  ],
  attemptAnswer(holding("12.00")),
);

const asHeld = (current: SentValue): Held =>
  current.voided
    ? nothing
    : { state: "present", amount: current.amount, entryDate: current.entryDate, category: current.category };
const current: Cell = (row) => answerDone(asHeld(row.current))(row);
tableRow(
  "Answer current",
  [current, sending, current, current, current, current, current, current, current],
  (row) => ({ type: "answer", answer: "current", held: asHeld(row.current) }),
);

// X is a voided record, so nothing differs from holding nothing.
tableRow(
  "Answer nothing",
  [answerFresh, sending, answerFresh, answerFresh, answerFresh, answerFresh, answerFresh, answerFresh, answerDone(nothing)],
  { type: "answer", answer: "nothing", held: nothing },
);

describe("Answers before send_from", () => {
  const pinned = { ...ROWS.X, failureCode: "before_send_from" };
  it("X: keep if it still holds nothing and is before_send_from", () => {
    const row = { ...pinned, sendFrom: "2026-04-01" };
    expect(decide(row, { type: "answer", answer: "nothing", held: nothing })).toEqual({ kind: "keep" });
    expect(decide(row, { type: "answer", answer: "current", held: nothing })).toEqual({ kind: "keep" });
  });
  it("a never-attempted row that then holds nothing is not_needed", () => {
    const row = make({ status: "synced", held: holding("12.00"), neverAttempted: true, sendFrom: "2026-04-01" });
    expect(decide(row, { type: "answer", answer: "nothing", held: nothing })).toEqual({
      kind: "change",
      change: { ...shut(row), ...settle, provider: "default" },
    });
  });
  it("an attempted row is not shut out", () => {
    const row = make({ status: "synced", held: holding("12.00"), sendFrom: "2026-04-01" });
    expect(decide(row, { type: "answer", answer: "nothing", held: nothing })).toEqual({
      kind: "change",
      change: { ...answerFresh(row), provider: "default" },
    });
  });
});

const unchanged = (held: Held, operation: "create" | "update" | "void", priorSuperseded = false): Trigger => ({
  type: "answer",
  answer: "unchanged",
  held,
  operation,
  priorSuperseded,
  refusedSend: false,
});

describe("a send the provider refused and never accepted", () => {
  it.each([
    ["refused", null, true],
    ["not_reached", null, true],
    ["unknown", "refused", true],
    ["unknown", "not_reached", true],
    ["refused", "not_reached", true],
    ["refused", "accepted", false],
    ["accepted", "refused", false],
    ["unknown", null, false],
  ] as const)("outcome %s, late %s: refused %s", (outcome, late, refused) => {
    expect(wasRefused(outcome, late)).toBe(refused);
  });
  it("is not offered as `attempt`", () => {
    const trigger: Trigger = { ...attemptAnswer(holding("12.00")), refusedSend: true } as Trigger;
    expect(decide(ROWS.C, trigger)).toEqual({ kind: "refused", code: "ANSWER_NOT_OFFERED" });
  });
});
tableRow(
  "Answer unchanged, record then differs",
  [notUnsettled, sending, notUnsettled, notUnsettled, notUnsettled, notUnsettled, answerFresh, answerFresh, notUnsettled],
  unchanged(holding("11.00"), "update"),
);
tableRow(
  "Answer unchanged, nothing differs",
  [
    notUnsettled, sending, notUnsettled, notUnsettled, notUnsettled, notUnsettled,
    answerDone(holding("12.00")), answerDone(holding("12.00")), notUnsettled,
  ],
  unchanged(holding("12.00"), "void"),
);
describe("Answer unchanged is not offered", () => {
  it.each(["C", "U"] as const)("%s: for a create, or once a later attempt was accepted", (state) => {
    const offered = { kind: "refused", code: "ANSWER_NOT_OFFERED" };
    expect(decide(ROWS[state], unchanged(nothing, "create"))).toEqual(offered);
    expect(decide(ROWS[state], unchanged(holding(), "update", true))).toEqual(offered);
  });
});

// ---- outcomes and late answers --------------------------------------------------------------------

/** What the syncing row's attempt sent: the row's current value unless a test says otherwise. */
function outcome(of: Recorded["outcome"], over: Partial<Recorded> = {}): Recorded {
  return {
    outcome: of,
    errorCode: of === "refused" ? "duplicate" : null,
    sent: value("12.00"),
    heldIfAccepted: holding("12.00"),
    retryEnabled: true,
    ...over,
  };
}
const sendingS = make({ status: "syncing" });
const flaggedS = { ...sendingS, needsCheck: true };
const lateFlag = (row: RowFacts): Change => ({
  ...kept(row),
  status: "needs_attention",
  nextAttempt: "cleared",
  failureCode: "late_answer",
});
const recorded = (row: RowFacts, of: Recorded) => {
  const got = recordOutcome(row, of);
  expect(got.kind).toBe("change");
  return got.kind === "change" ? got.change : null;
};

describe("Outcome table, row without needs_check", () => {
  it("accepted: done", () => {
    expect(recorded(sendingS, outcome("accepted"))).toEqual(done(sendingS, holding("12.00")));
  });
  it("accepted: fresh if it still differs", () => {
    const row = { ...sendingS, current: value("13.00") };
    expect(recorded(row, outcome("accepted"))).toEqual(fresh(row));
  });
  it.each(["refused", "not_reached"] as const)("%s: again if the sent value changed", (of) => {
    const row = { ...sendingS, current: value("13.00"), attemptCount: 4 };
    expect(recorded(row, outcome(of, { retryEnabled: false }))).toEqual(placed(again(row), row.held));
  });
  it.each(["refused", "not_reached"] as const)("%s: done if the value changed and nothing differs", (of) => {
    const row = { ...sendingS, held: holding("13.00"), current: value("13.00") };
    expect(recorded(row, outcome(of))).toEqual(done(row));
  });
  it.each(["refused", "not_reached"] as const)("%s: F, counted, next attempt set", (of) => {
    const row = { ...sendingS, attemptCount: 3 };
    expect(recorded(row, outcome(of))).toEqual({
      ...kept(row),
      status: "failed",
      nextAttempt: "after_retry",
      attemptCount: 4,
      failureCode: of === "refused" ? "duplicate" : null,
      provider: "default",
    });
  });
  it.each([
    ["the fifth", 4, true],
    ["retries off", 0, false],
  ] as const)("refused: M, %s", (_, attemptCount, retryEnabled) => {
    const row = { ...sendingS, attemptCount };
    expect(recorded(row, outcome("refused", { retryEnabled }))).toEqual({
      ...kept(row),
      status: "needs_attention",
      nextAttempt: "cleared",
      attemptCount: attemptCount + 1,
      failureCode: "max_retries",
      provider: "default",
    });
  });
  it("unknown: U", () => {
    const change = recorded(sendingS, outcome("unknown"));
    expect(change).toEqual({
      ...kept(sendingS),
      status: "needs_attention",
      nextAttempt: "cleared",
      failureCode: "outcome_unknown",
    });
  });
  it("not_made: P, count kept", () => {
    const row = { ...sendingS, attemptCount: 2 };
    expect(recorded(row, outcome("not_made"))).toEqual({
      ...kept(row),
      status: "pending",
      nextAttempt: "cleared",
      failureCode: null,
      provider: "default",
    });
  });
  it("not_made: done when nothing differs any more", () => {
    const row = { ...sendingS, held: holding("12.00") };
    expect(recorded(row, outcome("not_made"))).toEqual(done(row));
  });
});

describe("Outcome table, row with needs_check", () => {
  it("accepted: C, request cleared", () => {
    expect(recorded(flaggedS, outcome("accepted"))).toEqual({
      ...lateFlag(flaggedS),
      request: "cleared",
      attemptCount: 0,
    });
  });
  it("accepted and still differing: C, queued again", () => {
    const row = { ...flaggedS, current: value("13.00") };
    expect(recorded(row, outcome("accepted"))).toMatchObject({ status: "needs_attention", queuedAt: "now" });
  });
  it.each(["refused", "not_reached"] as const)("%s: C, counted, next attempt cleared", (of) => {
    expect(recorded(flaggedS, outcome(of))).toEqual({ ...lateFlag(flaggedS), attemptCount: 1 });
  });
  it("unknown: U", () => {
    expect(recorded(flaggedS, outcome("unknown"))).toMatchObject({
      status: "needs_attention",
      failureCode: "outcome_unknown",
      needsCheck: true,
    });
  });
  it("not_made: C", () => {
    expect(recorded(flaggedS, outcome("not_made"))).toEqual(lateFlag(flaggedS));
  });
});

const late = (of: Late["outcome"], over: Partial<Late> = {}): Late => ({
  ...outcome(of),
  outcome: of,
  toUnsettledAttempt: false,
  settledAs: null,
  newerAttempt: false,
  ...over,
});
const flag = (row: RowFacts): Change => ({ ...kept(row), needsCheck: true, checkAttempt: "this" });
const toC = (row: RowFacts): Change => ({ ...lateFlag(row), needsCheck: true, checkAttempt: "this", request: "cleared" });

describe("Late answer to the attempt the row is unsettled on", () => {
  const to = { toUnsettledAttempt: true };
  it.each(["accepted", "refused", "not_reached"] as const)("%s is the answer", (of) => {
    expect(lateAnswer(ROWS.U, late(of, to))).toEqual(recordOutcome(ROWS.U, outcome(of)));
    expect(lateAnswer(ROWS.U, late(of, to)).kind).toBe("change");
  });
});

describe("Late answer otherwise", () => {
  it.each([
    ["accepted", "current"],
    ["accepted", "nothing"],
    ["accepted", "unchanged"],
    ["accepted", "another"],
    ["refused", "attempt"],
    ["not_reached", "attempt"],
  ] as const)("%s contradicts the answer %s", (of, settledAs) => {
    const row = ROWS.P;
    expect(lateAnswer(row, late(of, { settledAs }))).toEqual({ kind: "change", change: toC(row) });
  });
  it.each([
    ["accepted", "attempt"],
    ["refused", "nothing"],
    ["not_reached", "current"],
  ] as const)("%s after the answer %s is only shown", (of, settledAs) => {
    expect(lateAnswer(ROWS.Y, late(of, { settledAs }))).toEqual({ kind: "keep" });
  });
  it.each(["P", "Y", "F", "M", "K", "C", "X"] as const)("%s becomes C when a newer attempt exists", (state) => {
    const row = ROWS[state];
    expect(lateAnswer(row, late("refused", { newerAttempt: true }))).toEqual({ kind: "change", change: toC(row) });
  });
  it.each(["S", "U"] as const)("%s keeps its status and is flagged", (state) => {
    const row = ROWS[state];
    expect(lateAnswer(row, late("accepted", { newerAttempt: true }))).toEqual({ kind: "change", change: flag(row) });
  });
});

describe("A late unknown says nothing", () => {
  it.each(STATES)("%s: whichever attempt it is", (state) => {
    for (const over of [{ toUnsettledAttempt: true }, { newerAttempt: true }, { settledAs: "attempt" as const }]) {
      expect(lateAnswer(ROWS[state], late("unknown", over))).toEqual({ kind: "keep" });
    }
  });
});

describe("an unsettled attempt", () => {
  const unknown = { outcome: "unknown", settledAs: null, lateOutcome: null } as const;
  it("is unknown, unanswered and not answered late", () => {
    expect(isUnsettled(unknown)).toBe(true);
    expect(isUnsettled({ ...unknown, lateOutcome: "refused" })).toBe(false);
    expect(isUnsettled({ ...unknown, settledAs: "nothing" })).toBe(false);
    expect(isUnsettled({ ...unknown, outcome: "accepted" })).toBe(false);
    expect(isUnsettled({ ...unknown, outcome: null })).toBe(false);
  });
});

describe("accountingStatus", () => {
  const row = { status: "synced", needsCheck: false, excluded: false, confirmedHow: "provider" } as const;
  it.each([
    ["not_queued", null],
    ["sent", row],
    ["recorded_by_hand", { ...row, confirmedHow: "by_hand" }],
    ["waiting", { ...row, status: "pending" }],
    ["sending", { ...row, status: "syncing", excluded: true }],
    ["retry_required", { ...row, status: "failed" }],
    ["needs_attention", { ...row, status: "needs_attention" }],
    ["needs_attention", { ...row, status: "syncing", needsCheck: true }],
    ["needs_attention", { ...row, needsCheck: true, excluded: true }],
    ["do_not_send", { ...row, excluded: true }],
    ["not_needed", { ...row, status: "not_needed" }],
  ] as const)("is %s", (shown, of) => expect(displayStatus(of)).toBe(shown));
});
