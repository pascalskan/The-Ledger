import type { UnitOfWork } from "../../../platform";
import { readAccountingFacts } from "../../financial_normalization";
import { AUDIT_CATALOGUE } from "../domain/catalogue";
import type { SettingsRepository } from "../domain/change-store";
import { correctionNotice, type Held } from "../domain/differs";
import type { Provider } from "../domain/providers";
import { rowFacts } from "../domain/row-change";
import type { SendRepository } from "../domain/send-store";
import type { Attempt, StoredValues, SyncRow } from "../domain/sync-row-store";
import { isUnsettled, type RowFacts } from "../domain/state-machine";
import type { RetryMinutes, SyncMode } from "../domain/values";

// What every writer of a row shares (Phase 6 specification §4.4 to §4.6, §8): the settings and Financial's
// answer as they are now, the row as the state machine judges it, and the entries about it.

export interface Stores {
  readonly settings: SettingsRepository<UnitOfWork>;
  readonly store: SendRepository<UnitOfWork>;
}

export interface SendSettings {
  /** Null while there is none, or it is not enabled. */
  readonly defaultProvider: Provider | null;
  readonly enabled: readonly Provider[];
  readonly syncMode: SyncMode;
  readonly retryEnabled: boolean;
  readonly retryMinutes: RetryMinutes;
  readonly sendFrom: string | null;
}

export async function settingsNow(stores: Pick<Stores, "settings">, uow: UnitOfWork): Promise<SendSettings> {
  const { defaultProvider, ...settings } = await stores.settings.read(uow);
  const enabled = await stores.settings.enabledProviders(uow);
  return {
    ...settings,
    enabled,
    defaultProvider: defaultProvider !== null && enabled.includes(defaultProvider) ? defaultProvider : null,
  };
}

/** What Financial answers now, as the row keeps it; null if it answers nothing. */
export async function valuesNow(uow: UnitOfWork, recordId: string): Promise<StoredValues | null> {
  const [facts] = await readAccountingFacts(uow, [recordId]);
  if (facts === undefined) return null;
  const { voided, amount, entryDate, category, sequence, correctionId } = facts;
  return { voided, amount, entryDate, category, sequence, correctionId };
}

/** A row as read for judging: what the other books hold kept as one value. */
type JudgedRow = Pick<
  SyncRow,
  "status" | "failureCode" | "needsCheck" | "excluded" | "attemptCount" | "held" | "approvedOn"
>;

/** The row as the state machine judges it, with what Financial answers now. Built before any write. */
export const factsOf = (
  row: JudgedRow,
  attempts: readonly Pick<Attempt, "outcome" | "settledAs" | "lateOutcome">[],
  sendFrom: string | null,
  current: StoredValues,
): RowFacts =>
  rowFacts(
    {
      ...row,
      heldState: row.held.state,
      heldAmount: row.held.amount,
      heldEntryDate: row.held.entryDate,
      heldCategory: row.held.category,
      currentVoided: current.voided,
      currentAmount: current.amount,
      currentEntryDate: current.entryDate,
      currentCategory: current.category,
    },
    // Any send of the row, whichever it names: while one is unsettled the row stays as it is.
    { unsettled: attempts.some(isUnsettled), neverAttempted: attempts.length === 0 },
    sendFrom,
  );

/** The object of every entry about a row: its record, its job. */
export const about = (row: Pick<SyncRow, "recordId" | "jobId">) => ({
  sourceObjectType: "expense_entry",
  sourceObjectId: row.recordId,
  jobId: row.jobId,
  externalReference: row.jobId,
});

/** A correction entry: from the original record to the correction. */
export const towards = (correctionId: string) => ({
  destinationObjectType: "correction_record",
  destinationObjectId: correctionId,
});

/**
 * What a unit that stores new values or sets what is held does about `correction_required_for`. A new
 * correction is reported only when what is sent or held changed.
 */
export function noticeFor(
  row: Pick<SyncRow, "correctionRequiredFor">,
  values: StoredValues,
  held: Held,
  changed: boolean,
): { readonly requiredFor?: string | null; readonly report: boolean; readonly closed: string | null } {
  const notice = correctionNotice(values, held, values.correctionId, row.correctionRequiredFor);
  if (notice === "close") return { requiredFor: null, report: false, closed: row.correctionRequiredFor };
  if (notice === "report" && changed) return { requiredFor: values.correctionId, report: true, closed: null };
  return { report: false, closed: null };
}

export async function reportCorrection(
  uow: UnitOfWork,
  row: Pick<SyncRow, "recordId" | "jobId">,
  provider: Provider,
  held: Held,
  values: StoredValues,
): Promise<void> {
  if (values.correctionId === null) return;
  await uow.audit.append({
    ...about(row),
    ...towards(values.correctionId),
    entryType: AUDIT_CATALOGUE.correctionRequired.type,
    previousValue: { amount: held.amount, entryDate: held.entryDate, category: held.category },
    newValue: {
      amount: values.voided ? "0.00" : values.amount,
      entryDate: values.entryDate,
      category: values.category,
      voided: values.voided,
      simulated: provider === "simulated",
    },
  });
}
