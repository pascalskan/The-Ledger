// The audit entry types and event types this module owns (Phase 4 spec §7, §8), those of part 4.1.
// The use cases name them from here, so a type cannot be written that was not registered.

interface Registration {
  readonly type: string;
  readonly jobRequired: boolean;
}

export const AUDIT_CATALOGUE = {
  timesheetPendingReview: { type: "timesheet_pending_review", jobRequired: true },
  submissionPendingReview: { type: "submission_pending_review", jobRequired: true },
  timesheetRejected: { type: "timesheet_rejected", jobRequired: true },
  reportRejected: { type: "report_rejected", jobRequired: true },
  expenseRejected: { type: "expense_rejected", jobRequired: true },
  submissionRejected: { type: "submission_rejected", jobRequired: true },
  submissionWithdrawn: { type: "submission_withdrawn", jobRequired: true },
} as const satisfies Record<string, Registration>;

export const EVENT_CATALOGUE = {
  timesheetSubmitted: { type: "TimesheetSubmitted", jobRequired: true },
  timesheetRejected: { type: "TimesheetRejected", jobRequired: true },
  reportRejected: { type: "ReportRejected", jobRequired: true },
  expenseRejected: { type: "ExpenseRejected", jobRequired: true },
  timesheetWithdrawn: { type: "TimesheetWithdrawn", jobRequired: true },
  reportWithdrawn: { type: "ReportWithdrawn", jobRequired: true },
  expenseWithdrawn: { type: "ExpenseWithdrawn", jobRequired: true },
} as const satisfies Record<string, Registration>;
