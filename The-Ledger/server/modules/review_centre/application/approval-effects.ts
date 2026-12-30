import { definePort, type UnitOfWork } from "../../../platform";

// The port through which an approval becomes a financial record (§4.7). Financial Normalization
// provides it and start-up requires a provider; only where a test's factory option leaves it without
// one is every approval refused. Money and quantities are decimal text.

export interface ApprovedSubmission {
  readonly submissionId: string;
  readonly jobId: string;
  /** The author: `work_of` where set, else the sender. */
  readonly workerId: string;
  readonly approvedBy: string;
  readonly approvedAt: Date;
}

export interface FinancialRecordRef {
  readonly recordType: string;
  readonly recordId: string;
}

export interface ApprovedTimesheet extends ApprovedSubmission {
  readonly shiftId: string;
  readonly startedAt: Date;
  readonly endedAt: Date;
  readonly breakMinutes: number;
  readonly workedSeconds: number;
  readonly billableSeconds: number;
  readonly rate: string;
  readonly rateCurrency: string;
  readonly rateSource: string;
  readonly grossValue: string;
  readonly billableAdjustmentReason: string | null;
  readonly pmClosed: boolean;
}

export interface ApprovedReport extends ApprovedSubmission {
  readonly shiftId: string;
  readonly stockLines: readonly {
    readonly lineNo: number;
    readonly stockItemId: string;
    readonly quantity: string;
    readonly unit: string;
    readonly locationId: string | null;
  }[];
  readonly equipmentLines: readonly { readonly lineNo: number; readonly assetId: string; readonly durationMinutes: number }[];
}

export interface ApprovedExpense extends Omit<ApprovedSubmission, "workerId"> {
  /** Null for a direct cost: it has no worker (§4.5a). */
  readonly workerId: string | null;
  /** Who sent it: the worker, the manager who entered it again, or who added a direct cost. */
  readonly submittedBy: string;
  readonly isDirect: boolean;
  /** Why it was added by hand: present exactly on a direct cost. */
  readonly directReason: string | null;
  readonly amount: string;
  readonly currency: string;
  readonly category: string;
  readonly dateIncurred: string;
  readonly description: string;
  readonly billableToClient: boolean;
  readonly sourceIssueId: string | null;
  readonly receiptFileId: string | null;
  readonly receiptOverrideReason: string | null;
  readonly arrivedLate: boolean;
}

/** What the report's lines were priced at, for the approver's answer alone. */
export interface AppliedReport {
  readonly stockLines: readonly {
    readonly lineNo: number;
    readonly locationId: string;
    readonly locationName: string;
    readonly unitCost: string;
    readonly currency: string;
  }[];
  readonly equipmentLines: readonly {
    readonly lineNo: number;
    readonly costModel: "per_hour" | "per_use";
    readonly costRate: string;
    readonly currency: string;
  }[];
}

export interface ApprovalEffects {
  timesheetApproved(uow: UnitOfWork, timesheet: ApprovedTimesheet): Promise<readonly FinancialRecordRef[]>;
  reportApproved(
    uow: UnitOfWork,
    report: ApprovedReport,
  ): Promise<{ readonly records: readonly FinancialRecordRef[]; readonly applied: AppliedReport }>;
  expenseApproved(uow: UnitOfWork, expense: ApprovedExpense): Promise<readonly FinancialRecordRef[]>;
}

export const approvalEffectsPort = definePort<ApprovalEffects>("review_centre.approvalEffects", {
  humanOnly: true,
  roles: ["ceo", "pm"],
});
