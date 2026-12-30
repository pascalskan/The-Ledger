import { InvalidValueError } from "./errors";
import { negate } from "./decimal";

// Approved usage as Financial Normalization tells it (§4.7): what an event says, what was applied, and
// when the two are the same. An event carries no cost.

/** At most this many of each kind are asked about at once (§5.5). */
export const ASKED_MAX = 200;

export interface Mutation {
  readonly mutationId: string;
  readonly jobId: string;
  readonly workerId: string;
  readonly submissionId: string;
  readonly stockItemId: string;
  readonly locationId: string;
  /** Above zero, as used; the movement stores it negated. */
  readonly quantity: string;
}

export interface EquipmentRecord {
  readonly equipmentRecordId: string;
  readonly jobId: string;
  readonly workerId: string;
  readonly submissionId: string;
  readonly assetId: string;
  readonly durationMinutes: number;
}

export interface UsageMovement {
  readonly movementId: string;
  readonly mutation: Mutation;
}

/** The movement of a mutation as stored: its quantity is negative. */
export type AppliedMutation = Mutation;

export const isSameMutation = (applied: AppliedMutation, sent: Mutation): boolean =>
  applied.jobId === sent.jobId &&
  applied.workerId === sent.workerId &&
  applied.submissionId === sent.submissionId &&
  applied.stockItemId === sent.stockItemId &&
  applied.locationId === sent.locationId &&
  applied.quantity === negate(sent.quantity);

export const isSameEquipmentRecord = (applied: EquipmentRecord, sent: EquipmentRecord): boolean =>
  applied.jobId === sent.jobId &&
  applied.workerId === sent.workerId &&
  applied.submissionId === sent.submissionId &&
  applied.assetId === sent.assetId &&
  applied.durationMinutes === sent.durationMinutes;

export function requireFew(asked: readonly unknown[]): void {
  if (asked.length > ASKED_MAX) {
    throw new InvalidValueError("ids", "out_of_range", "Ask about at most 200 records at once.");
  }
}

/** The writes of the usage subscriber, and what was written, by the event's id. */
export interface AppliedUsageRepository<U> {
  /** False where the mutation has its movement already. */
  insertMovement(uow: U, movement: UsageMovement): Promise<boolean>;
  mutations(uow: U, mutationIds: readonly string[]): Promise<AppliedMutation[]>;
  /** False where the record has its row already. */
  insertEquipment(uow: U, record: EquipmentRecord): Promise<boolean>;
  equipmentRecords(uow: U, equipmentRecordIds: readonly string[]): Promise<EquipmentRecord[]>;
}
