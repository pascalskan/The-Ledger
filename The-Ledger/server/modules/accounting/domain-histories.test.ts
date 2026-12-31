import { describe, expect, it } from "vitest";
import { differs, type SentValue } from "./domain/differs";
import { heldAfterAnswer, heldFromAccepted, typedByHand, type HeldRecord, type SentAttempt } from "./domain/held";
import {
  decide,
  isUnsettled,
  lateAnswer,
  recordOutcome,
  stateName,
  type Decision,
  type RowFacts,
  type Trigger,
} from "./domain/state-machine";
import type { LateOutcome, Operation, Outcome, SettledAs, SyncStatus } from "./domain/values";

// Every history of one row to a fixed depth, built as the use cases would build it from the decisions, so
// that rules holding across several steps are asked: what no single cell says.

const APPROVED = "2026-03-02";
const DATES = ["2026-03-01", "2026-04-01"] as const;
/** Two amounts and a void: enough for a value to change, change back and be reinstated. */
const value = (amount: "10" | "11" | "void"): SentValue => ({
  voided: amount === "void",
  amount: amount === "void" ? "0" : amount,
  entryDate: APPROVED,
  category: "travel",
});
type Record3 = "10" | "11" | "void";

const NOTHING: HeldRecord = {
  state: "nothing",
  amount: null,
  entryDate: null,
  category: null,
  sequence: null,
  attemptId: null,
  externalId: null,
  confirmedHow: null,
  confirmedBy: null,
  confirmedAt: null,
};

interface Attempt {
  readonly operation: Operation;
  readonly sent: SentValue;
  readonly prior: HeldRecord;
  readonly outcome: Outcome | null;
  readonly late: LateOutcome | null;
  readonly settledAs: SettledAs | null;
}

interface World {
  /** What Financial holds now; the row has what it last answered. */
  readonly record: Record3;
  readonly stored: Record3;
  readonly status: SyncStatus;
  readonly failureCode: string | null;
  readonly needsCheck: boolean;
  readonly excluded: boolean;
  readonly attemptCount: number;
  readonly held: HeldRecord;
  readonly attempts: readonly Attempt[];
  readonly checkAttempt: number | null;
  readonly sendFrom: (typeof DATES)[number];
}

const start: World = {
  record: "10",
  stored: "10",
  status: "pending",
  failureCode: null,
  needsCheck: false,
  excluded: false,
  attemptCount: 0,
  held: NOTHING,
  attempts: [],
  checkAttempt: null,
  sendFrom: DATES[0],
};

const MOST_ATTEMPTS = 3;
const current = (w: World) => w.attempts.length - 1;
const unsettled = (w: World) => {
  const attempt = w.attempts[current(w)];
  return attempt !== undefined && isUnsettled({ ...attempt, lateOutcome: attempt.late });
};

const facts = (w: World): RowFacts => ({
  status: w.status,
  failureCode: w.failureCode,
  needsCheck: w.needsCheck,
  unsettled: unsettled(w),
  excluded: w.excluded,
  attemptCount: w.attemptCount,
  held: w.held,
  current: value(w.stored),
  neverAttempted: w.attempts.length === 0,
  approvedOn: APPROVED,
  sendFrom: w.sendFrom,
});

function applied(w: World, decision: Decision): World {
  if (decision.kind !== "change") return w;
  const { change } = decision;
  return {
    ...w,
    status: change.status,
    failureCode: change.failureCode,
    needsCheck: change.needsCheck,
    excluded: change.excluded,
    attemptCount: change.attemptCount,
    checkAttempt: change.checkAttempt === "cleared" ? null : w.checkAttempt,
  };
}

const sentAttempt = (w: World, index: number): SentAttempt => {
  const attempt = w.attempts[index]!;
  return {
    attemptId: `a${index}`,
    operation: attempt.operation,
    amount: attempt.sent.amount,
    entryDate: attempt.sent.entryDate,
    category: attempt.sent.category,
    sequence: index,
    externalId: null,
    prior: attempt.prior,
  };
};

const withAttempt = (w: World, index: number, over: Partial<Attempt>): World => ({
  ...w,
  attempts: w.attempts.map((attempt, i) => (i === index ? { ...attempt, ...over } : attempt)),
});

interface Step {
  readonly name: string;
  readonly world: World;
}

/** What can happen next. Each command reads Financial afresh, as the use cases do. */
function steps(w: World): Step[] {
  const found: Step[] = [];
  const add = (name: string, world: World) => found.push({ name, world });
  const fresh: World = { ...w, stored: w.record };
  const command = (name: string, trigger: Trigger) => {
    const decision = decide(facts(w), trigger);
    if (decision.kind === "change") add(name, applied(w, decision));
  };

  for (const record of ["10", "11", "void"] as const) if (record !== w.record) add(`record ${record}`, { ...w, record });
  add("sweep", applied(fresh, decide(facts(fresh), { type: "sweep", previous: value(w.stored) })));

  if (w.attempts.length < MOST_ATTEMPTS) {
    const decision = decide(facts(fresh), {
      type: "claim",
      canUpdate: true,
      canVoid: true,
      typedByHand: typedByHand(w.held),
    });
    if (decision.kind === "change") {
      const next = applied(fresh, decision);
      const { operation } = decision;
      add(
        "claim",
        operation === undefined
          ? next
          : {
              ...next,
              attempts: [
                ...w.attempts,
                { operation, sent: value(w.record), prior: w.held, outcome: null, late: null, settledAs: null },
              ],
            },
      );
    }
  }

  const recorded = (index: number, outcome: Outcome) => ({
    outcome,
    errorCode: "no",
    sent: w.attempts[index]!.sent,
    heldIfAccepted: heldFromAccepted(sentAttempt(w, index), w.held),
    retryEnabled: true,
  });
  if (w.status === "syncing") {
    for (const outcome of ["accepted", "refused", "unknown", "not_made"] as const) {
      const decision = recordOutcome(facts(fresh), recorded(current(w), outcome));
      const next = withAttempt(applied(fresh, decision), current(w), { outcome });
      add(outcome, outcome === "accepted" ? { ...next, held: recorded(current(w), outcome).heldIfAccepted } : next);
    }
  }
  // A call that was made and lost can still answer.
  w.attempts.forEach((attempt, index) => {
    if (attempt.outcome !== "unknown" || attempt.late !== null) return;
    for (const outcome of ["accepted", "refused"] as const) {
      const toUnsettledAttempt = index === current(w) && unsettled(w);
      const decision = lateAnswer(facts(fresh), {
        ...recorded(index, outcome),
        outcome,
        toUnsettledAttempt,
        settledAs: attempt.settledAs,
        newerAttempt: index < current(w),
      });
      // A late answer that changes nothing writes only itself: a new value is the sweep's to store.
      let next = withAttempt(decision.kind === "keep" ? w : applied(fresh, decision), index, { late: outcome });
      if (decision.kind === "change" && decision.change.checkAttempt === "this") next = { ...next, checkAttempt: index };
      if (toUnsettledAttempt && outcome === "accepted") {
        next = { ...next, held: recorded(index, outcome).heldIfAccepted };
      }
      add(`late ${outcome}`, next);
    }
  });

  const answer = (name: string, held: HeldRecord, trigger: Trigger, named: number | null) => {
    const decision = decide(facts(fresh), trigger);
    if (decision.kind === "refused" || decision.kind === "not_applicable") return;
    let next: World = { ...applied(fresh, decision), held: decision.kind === "keep" ? w.held : held };
    if (unsettled(w)) next = withAttempt(next, current(w), { settledAs: named === current(w) ? "attempt" : "current" });
    add(name, next);
  };
  const currentHeld = heldAfterAnswer(
    { answer: "current", current: value(w.record), sequence: 0, externalId: null },
    w.held,
  );
  answer("current", currentHeld, { type: "answer", answer: "current", held: currentHeld }, null);
  const nothing = heldAfterAnswer({ answer: "nothing" }, w.held);
  answer("nothing", nothing, { type: "answer", answer: "nothing", held: nothing }, null);
  const offered = [
    ...(unsettled(w) ? [current(w)] : []),
    ...(w.needsCheck && w.checkAttempt !== null ? [w.checkAttempt] : []),
  ];
  for (const index of offered) {
    const attempt = sentAttempt(w, index);
    const laterAccepted = w.attempts.slice(index + 1).some((a) => a.outcome === "accepted" || a.late === "accepted");
    for (const given of ["attempt", "unchanged"] as const) {
      const held = heldAfterAnswer(
        given === "attempt" ? { answer: given, attempt, externalId: null } : { answer: given, attempt },
        w.held,
      );
      const trigger = { type: "answer", answer: given, held, operation: attempt.operation, laterAccepted } as const;
      answer(given, held, trigger, index);
    }
  }

  command("retry", { type: "retry" });
  command("exclude", { type: "exclude" });
  command("include", { type: "include" });
  if (w.sendFrom === DATES[0]) {
    const later: World = { ...w, sendFrom: DATES[1] };
    add("sendFrom later", applied(later, decide(facts(later), { type: "send_from_later" })));
  } else {
    add("sendFrom earlier", { ...w, sendFrom: DATES[0] });
  }
  return found;
}

const shutOut = (w: World) => w.attempts.length === 0 && w.held.state === "nothing" && APPROVED < w.sendFrom;

/** The rules broken by taking `step` from `w`. */
function broken(w: World, { name, world: next }: Step): string[] {
  const found: string[] = [];
  // The database lets only a person clear it.
  if (w.needsCheck && !next.needsCheck && !["current", "nothing", "attempt", "unchanged"].includes(name)) {
    found.push("a flag cleared without an answer");
  }
  if (name === "claim") {
    const state = stateName(facts(w));
    if (state === "U" || state === "C") found.push("a claim from U or C");
    if (next.attempts.length > w.attempts.length && next.attempts.at(-1)!.operation === "create") {
      if (w.held.state === "present") found.push("a create while something is held");
    }
  }
  if (next.status === "synced" && differs(value(next.stored), next.held)) found.push("synced while it differs");
  if (name === "sweep" && !next.needsCheck && !unsettled(next)) {
    const differing = differs(value(next.stored), next.held);
    if (next.status === "pending" && !differing) found.push("pending with nothing to send");
    if (next.status === "not_needed" && differing && !shutOut(next)) found.push("not needed although it differs");
  }
  return found;
}

/** From any state: the send in hand ends, then a person says the books hold the current value. */
function wayOut(w: World): boolean {
  const ended = w.status === "syncing" ? steps(w).find((step) => step.name === "unknown")!.world : w;
  const after = steps(ended).find((step) => step.name === "current")?.world ?? ended;
  return (
    (after.status === "synced" || after.status === "not_needed") && !after.needsCheck && !unsettled(after)
  );
}

const DEPTH = 7;

describe("every history of one row", () => {
  it(`keeps the rules to ${DEPTH} steps`, { timeout: 60_000 }, () => {
    const seen = new Set<string>([JSON.stringify(start)]);
    const failures = new Map<string, string>();
    let level: { world: World; history: string }[] = [{ world: start, history: "" }];
    for (let depth = 0; depth < DEPTH; depth += 1) {
      const next: typeof level = [];
      for (const { world, history } of level) {
        for (const step of steps(world)) {
          const path = `${history} > ${step.name}`;
          const rules = broken(world, step);
          if (!wayOut(step.world)) rules.push("no way out");
          for (const rule of rules) if (!failures.has(rule)) failures.set(rule, path);
          const key = JSON.stringify(step.world);
          if (!seen.has(key)) {
            seen.add(key);
            next.push({ world: step.world, history: path });
          }
        }
      }
      level = next;
    }
    expect([...failures]).toEqual([]);
    expect(seen.size).toBeGreaterThan(5000);
  });
});
