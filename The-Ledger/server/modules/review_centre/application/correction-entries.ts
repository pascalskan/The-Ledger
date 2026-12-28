import type { UnitOfWork } from "../../../platform";
import { AUDIT_CATALOGUE } from "../domain/catalogue";
import type { SubmissionType } from "../domain/codes";

// The entries of a row that corrects a rejected one (§8), beside those every new submission writes.

interface Source {
  readonly sourceObjectType: "Timesheet" | "Report" | "Expense";
  readonly sourceObjectId: string;
  readonly jobId: string;
  readonly externalReference: string;
}

/** `values` are those the type's resubmission entry holds beside the reference. */
export async function appendResubmitted(
  uow: UnitOfWork,
  source: Source,
  type: SubmissionType,
  rejectedSubmissionRef: string,
  values: Readonly<Record<string, string | number | boolean | null>> = {},
): Promise<void> {
  await uow.audit.append({
    ...source,
    entryType: AUDIT_CATALOGUE[`${type}Resubmitted`].type,
    newValue: { rejectedSubmissionRef, ...values },
  });
  for (const entry of [AUDIT_CATALOGUE.submissionCorrectionCreated, AUDIT_CATALOGUE.submissionResubmitted]) {
    await uow.audit.append({ ...source, entryType: entry.type, newValue: { rejectedSubmissionRef } });
  }
}
