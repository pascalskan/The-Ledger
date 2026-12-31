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
  wasRefused,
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
  readonly externalId: string | null;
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
    externalId: attempt.externalId,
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
  /** The provider the decision behind the step names. */
  readonly provider?: string | undefined;
}

const providerOf = (decision: Decision) => (decision.kind === "change" ? decision.change.provider : undefined);

/** What can happen next. Each command reads Financial afresh, as the use cases do. */
function steps(w: World): Step[] {
  const found: Step[] = [];
  const add = (name: string, world: World, decision?: Decision) =>
    found.push({ name, world, provider: decision && providerOf(decision) });
  const fresh: World = { ...w, stored: w.record };
  const command = (name: string, trigger: Trigger) => {
    const decision = decide(facts(w), trigger);
    if (decision.kind === "change") add(name, applied(w, decision), decision);
  };

  for (const record of ["10", "11", "void"] as const) if (record !== w.record) add(`record ${record}`, { ...w, record });
  const sweep = decide(facts(fresh), { type: "sweep", previous: value(w.stored) });
  add("sweep", applied(fresh, sweep), sweep);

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
                {
                  operation,
                  sent: value(w.record),
                  prior: w.held,
                  outcome: null,
                  late: null,
                  settledAs: null,
                  externalId: null,
                },
              ],
            },
        decision,
      );
    }
  }

  // An accepted send comes with an id or without one.
  const answers = (index: number, ...outcomes: Outcome[]) =>
    outcomes.flatMap((outcome) => [
      { outcome, externalId: null },
      ...(outcome === "accepted" ? [{ outcome, externalId: `e${index}` }] : []),
    ]);
  const recorded = (index: number, outcome: Outcome, externalId: string | null) => ({
    outcome,
    errorCode: "no",
    sent: w.attempts[index]!.sent,
    heldIfAccepted: heldFromAccepted({ ...sentAttempt(w, index), externalId }, w.held),
    retryEnabled: true,
  });
  if (w.status === "syncing") {
    const index = current(w);
    for (const { outcome, externalId } of answers(index, "accepted", "refused", "not_reached", "unknown", "not_made")) {
      const answered = recorded(index, outcome, externalId);
      const decision = recordOutcome(facts(fresh), answered);
      const next = withAttempt(applied(fresh, decision), index, { outcome, externalId });
      add(outcome, outcome === "accepted" ? { ...next, held: answered.heldIfAccepted } : next, decision);
    }
  }
  // A call that was made and lost can still answer.
  w.attempts.forEach((attempt, index) => {
    if (attempt.outcome !== "unknown" || attempt.late !== null) return;
    for (const { outcome, externalId } of answers(index, "accepted", "refused", "not_reached")) {
      if (outcome === "unknown" || outcome === "not_made") continue;
      const answered = recorded(index, outcome, externalId);
      const toUnsettledAttempt = index === current(w) && unsettled(w);
      const decision = lateAnswer(facts(fresh), {
        ...answered,
        outcome,
        toUnsettledAttempt,
        settledAs: attempt.settledAs,
        newerAttempt: index < current(w),
      });
      // A late answer that changes nothing writes only itself: a new value is the sweep's to store.
      const written = decision.kind === "keep" ? w : applied(fresh, decision);
      let next = withAttempt(written, index, { late: outcome, externalId });
      if (decision.kind === "change" && decision.change.checkAttempt === "this") next = { ...next, checkAttempt: index };
      if (toUnsettledAttempt && outcome === "accepted") {
        next = { ...next, held: answered.heldIfAccepted };
      }
      add(`late ${outcome}`, next, decision);
    }
  });

  const answer = (name: SettledAs, held: HeldRecord, trigger: Trigger, named: number | null) => {
    const decision = decide(facts(fresh), trigger);
    if (decision.kind === "refused" || decision.kind === "not_applicable") return;
    let next: World = { ...applied(fresh, decision), held: decision.kind === "keep" ? w.held : held };
    const settledAs = named === null || named === current(w) ? name : "another";
    if (unsettled(w)) next = withAttempt(next, current(w), { settledAs });
    add(name, next, decision);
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
      const refusedSend = wasRefused(w.attempts[index]!.outcome, w.attempts[index]!.late);
      const { operation } = attempt;
      const trigger = { type: "answer", answer: given, held, operation, laterAccepted, refusedSend } as const;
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

const acceptedBy = (attempt: Attempt) => attempt.outcome === "accepted" || attempt.late === "accepted";
const RECORDED = ["accepted", "refused", "not_reached", "unknown", "not_made"];
const ANSWERED = ["current", "nothing", "attempt", "unchanged"];

/** The rules on ids, acceptances and the provider a decision names. */
function brokenBooks(w: World, { name, world: next, provider }: Step): string[] {
  const found: string[] = [];
  const index = next.held.attemptId === null ? -1 : Number(next.held.attemptId.slice(1));
  const from = next.attempts[index];
  if (next.held !== w.held && from && ["accepted", "late accepted", "attempt"].includes(name)) {
    const known = from.operation === "create" ? null : from.prior.externalId;
    if (next.held.externalId !== (from.externalId ?? known)) found.push("another entry's id");
  }
  if (name === "current" && ![null, w.held.externalId].includes(next.held.externalId)) found.push("an id from nowhere");
  if (next.held.confirmedHow === "provider" && !(from && acceptedBy(from))) found.push("sent without an acceptance");
  if (name === "late accepted") {
    const late = next.attempts.findIndex((attempt, i) => attempt.late !== w.attempts[i]!.late);
    const known = next.needsCheck || index === late || next.attempts[late]!.settledAs === "attempt";
    if (!known) found.push("a late acceptance forgotten");
  }
  const free = next.held.state === "nothing" && next.status !== "syncing" && !next.needsCheck && !unsettled(next);
  if (provider === "default" && !free) found.push("moved although it may not");
  if (provider === "attempt" && next.held.state === "nothing") found.push("back to a provider that holds nothing");
  if (provider === "kept" && free && [...RECORDED, ...ANSWERED, "sweep"].includes(name)) found.push("left behind");
  return found;
}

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

const DEPTH = 6;

describe("every history of one row", () => {
  it(`keeps the rules to ${DEPTH} steps`, { timeout: 60_000 }, () => {
    // A second start, a row already sent: what takes a second entry to show is then within reach.
    const claimed = steps(start).find((step) => step.name === "claim")!.world;
    const sent = steps(claimed).find((step) => step.name === "accepted" && step.world.held.externalId !== null)!.world;
    const roots = [start, sent];
    const seen = new Set<string>(roots.map((world) => JSON.stringify(world)));
    const failures = new Map<string, string>();
    let level = roots.map((world, i) => ({ world, history: i === 0 ? "" : " > claim > accepted" }));
    for (let depth = 0; depth < DEPTH; depth += 1) {
      const next: typeof level = [];
      for (const { world, history } of level) {
        for (const step of steps(world)) {
          const path = `${history} > ${step.name}`;
          const rules = [...broken(world, step), ...brokenBooks(world, step)];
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
