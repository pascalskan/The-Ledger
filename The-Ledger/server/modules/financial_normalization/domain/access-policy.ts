import type { RecordType } from "./values";

// Who may do what, and what needs whose approval (Phase 5 spec §4.3, §4.4; D-36, D-43, D-49): the one
// place. No route, use case, repository, trigger or constraint names a role (gate row G5-88): they ask
// here. Companies may differ later, so each act is its own named rule.

export type ActorRole = "ceo" | "pm" | "worker";

export interface Person {
  readonly userId: string;
  readonly role: string;
}

/** Workers, clients and any other role are on no list: they reach nothing here. */
const WHO = {
  readRecords: ["ceo", "pm"],
  readJobTotals: ["ceo", "pm"],
  readCorrections: ["ceo", "pm"],
  requestCorrection: ["ceo", "pm"],
  approveCorrection: ["ceo"],
  rejectCorrection: ["ceo"],
  listUnexportedEntries: ["ceo"],
  exportPayroll: ["ceo"],
  downloadPayrollFile: ["ceo"],
  readPastExports: ["ceo"],
  readCorrectionsAfterExport: ["ceo"],
  checkUnappliedUsage: ["ceo"],
  /** Records of every job; anyone else who reads them reads those of jobs they manage now (D-25). */
  reachEveryJob: ["ceo"],
  /** The client charge is what was agreed with the client and pays nobody here (D-49). */
  correctAnyClientCharge: ["ceo"],
  /** The rate and value of one labour record or correction (D-26). */
  seeLabourValues: ["ceo"],
  /** A pay rate in a correction request (C5-24). */
  statePayRate: ["ceo"],
  /** Unit cost and equipment rate (D-43). */
  seeUnitCosts: ["ceo", "pm"],
  /** The classification frozen on a labour entry, read only (D-25). */
  seeClassification: ["ceo", "pm"],
  /** Whether an entry has been exported, and in which payroll record. */
  seePayrollFacts: ["ceo"],
} as const satisfies Record<string, readonly ActorRole[]>;

export type Act = keyof typeof WHO;

export const rolesFor = (act: Act): readonly ActorRole[] => WHO[act];

export const may = (role: string, act: Act): boolean => (WHO[act] as readonly string[]).includes(role);

/**
 * Whether a job's records are in reach: outside a manager's own jobs they are not found, though the
 * job itself is seen (D-25). The caller has already refused a role that may not read at all.
 */
export const reachesJob = (actor: Person, managesJob: boolean): boolean =>
  may(actor.role, "reachEveryJob") || managesJob;

/** What the own-item rules ask of a record. */
export interface Ownership {
  readonly recordType: RecordType;
  /** Whose work it is; null for a direct cost (D-48). */
  readonly workerId: string | null;
  /** Who sent it: not `workerId` on a re-entry or a direct cost. */
  readonly submittedBy: string;
}

const correctsAnyCharge = (actor: Person, record: Ownership): boolean =>
  record.recordType === "invoice_line_item" && may(actor.role, "correctAnyClientCharge");

/** Nobody asks to correct their own item, nor one they entered (D-36), but for the CEO's charge. */
export const mayRequestOn = (actor: Person, record: Ownership): boolean =>
  correctsAnyCharge(actor, record) || (actor.userId !== record.workerId && actor.userId !== record.submittedBy);

export type DecisionRule = "allowed" | "as_only_ceo" | "own_record";

/**
 * Deciding (approving or rejecting) a request. Who entered a cost decides only on someone else's
 * request, and only as the only active CEO who could: `as_only_ceo` asks the caller to find that out.
 */
export function decisionRule(actor: Person, record: Ownership, requestedBy: string): DecisionRule {
  if (correctsAnyCharge(actor, record)) return "allowed";
  if (actor.userId === record.workerId) return "own_record";
  if (actor.userId !== record.submittedBy) return "allowed";
  return requestedBy === actor.userId ? "own_record" : "as_only_ceo";
}

export interface Decision {
  readonly allowed: boolean;
  /** Recorded in the audit entry (§8). */
  readonly onlyCeo: boolean;
}

/** `isOnlyCeo` is the answer for `as_only_ceo`, asked after the locks; it is not read otherwise. */
export function decision(actor: Person, record: Ownership, requestedBy: string, isOnlyCeo: boolean): Decision {
  const rule = decisionRule(actor, record, requestedBy);
  const onlyCeo = rule === "as_only_ceo" && isOnlyCeo;
  return { allowed: rule === "allowed" || onlyCeo, onlyCeo };
}

/** The act that shows a record's figures; none for a cost and its charge, which every reader sees. */
const FIGURES: Record<RecordType, Act | null> = {
  timesheet_entry: "seeLabourValues",
  inventory_mutation: "seeUnitCosts",
  equipment_usage_record: "seeUnitCosts",
  expense_entry: null,
  invoice_line_item: null,
};

/**
 * Whether a record's figures are left out (§4.4): its rate or unit cost, its amounts, and of hours the
 * billable adjustment reason. An amount beside a quantity would say the unit value.
 */
export function hidesValues(actor: Person, recordType: RecordType): boolean {
  const act = FIGURES[recordType];
  return act !== null && !may(actor.role, act);
}

/** A reader who sees no figure of some kind is told when a request states one (§4.4). */
export const marksHiddenValues = (actor: Person): boolean =>
  Object.values(FIGURES).some((act) => act !== null && !may(actor.role, act));
