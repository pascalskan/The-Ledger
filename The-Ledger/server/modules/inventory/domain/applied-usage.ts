import { InvalidValueError } from "./errors";
import { negate } from "./decimal";
import { ASKED_MAX } from "./limit";

// Approved usage as Financial Normalization tells it (§4.7): what an event says, what was applied, and
// when the two are the same. An event carries no cost.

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

/** What a correction does to a count (§4.16). */
export interface StockChange {
  readonly stockItemId: string;
  readonly locationId: string;
  /** The signed change to the count: above 0 puts goods back. The movement stores it as sent. */
  readonly quantity: string;
}

/** A void or adjustment as its event says it. Only one with `stock` moves a level. */
export type Correction = { readonly correctionId: string; readonly jobId: string; readonly submissionId: string } & (
  | { readonly workerId: string | null; readonly stock: null }
  | { readonly workerId: string; readonly stock: StockChange }
);

export type StockCorrection = Extract<Correction, { stock: StockChange }>;

export interface CorrectionMovement {
  readonly movementId: string;
  readonly correction: StockCorrection;
}

/** The movement of a correction as stored. */
export type AppliedCorrection = StockChange & {
  readonly correctionId: string;
  readonly jobId: string;
  readonly workerId: string;
  readonly submissionId: string;
};

export const isSameCorrection = (applied: AppliedCorrection, sent: StockCorrection): boolean =>
  applied.jobId === sent.jobId &&
  applied.workerId === sent.workerId &&
  applied.submissionId === sent.submissionId &&
  applied.stockItemId === sent.stock.stockItemId &&
  applied.locationId === sent.stock.locationId &&
  applied.quantity === sent.stock.quantity;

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
    throw new InvalidValueError("ids", "out_of_range", `Ask about at most ${ASKED_MAX} records at once.`);
  }
}

/** The writes of the usage subscribers, and what was written, by the event's id. */
export interface AppliedUsageRepository<U> {
  /** False where the mutation has its movement already. */
  insertMovement(uow: U, movement: UsageMovement): Promise<boolean>;
  mutations(uow: U, mutationIds: readonly string[]): Promise<AppliedMutation[]>;
  /** False where the correction has its movement already. */
  insertCorrection(uow: U, movement: CorrectionMovement): Promise<boolean>;
  corrections(uow: U, correctionIds: readonly string[]): Promise<AppliedCorrection[]>;
  /** False where the record has its row already. */
  insertEquipment(uow: U, record: EquipmentRecord): Promise<boolean>;
  equipmentRecords(uow: U, equipmentRecordIds: readonly string[]): Promise<EquipmentRecord[]>;
}
