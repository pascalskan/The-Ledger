// The audit entry types and event types this module owns (Phase 4 spec §7, §8), those of part 4.1.
// The use cases name them from here, so a type cannot be written that was not registered.
// Part 4.2's intake follows those of part 4.1.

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
  submissionLimitReached: { type: "submission_limit_reached", jobRequired: true },
  reportSubmitted: { type: "report_submitted", jobRequired: true },
  reportPendingReview: { type: "report_pending_review", jobRequired: true },
  expenseSubmitted: { type: "expense_submitted", jobRequired: true },
  expensePendingReview: { type: "expense_pending_review", jobRequired: true },
  expenseDirectCostAdded: { type: "expense_direct_cost_added", jobRequired: true },
  issueExpenseLinked: { type: "issue_expense_linked", jobRequired: true },
  issueSubmitted: { type: "issue_submitted", jobRequired: true },
  issueAcknowledged: { type: "issue_acknowledged", jobRequired: true },
  issueInProgress: { type: "issue_in_progress", jobRequired: true },
  issueResolved: { type: "issue_resolved", jobRequired: true },
  issueClosed: { type: "issue_closed", jobRequired: true },
  issueCeoClosed: { type: "issue_ceo_closed", jobRequired: true },
  timesheetResubmitted: { type: "timesheet_resubmitted", jobRequired: true },
  reportResubmitted: { type: "report_resubmitted", jobRequired: true },
  expenseResubmitted: { type: "expense_resubmitted", jobRequired: true },
  submissionCorrectionCreated: { type: "submission_correction_created", jobRequired: true },
  submissionResubmitted: { type: "submission_resubmitted", jobRequired: true },
  timesheetApproved: { type: "timesheet_approved", jobRequired: true },
  reportApproved: { type: "report_approved", jobRequired: true },
  expenseApproved: { type: "expense_approved", jobRequired: true },
  submissionApproved: { type: "submission_approved", jobRequired: true },
  timesheetBillableHoursAdjusted: { type: "timesheet_billable_hours_adjusted", jobRequired: true },
  timesheetOverlapConfirmed: { type: "timesheet_overlap_confirmed", jobRequired: true },
  expenseReceiptOverride: { type: "expense_receipt_override", jobRequired: true },
  expenseBillableApproved: { type: "expense_billable_approved", jobRequired: true },
  submissionCorrectedOnTop: { type: "submission_corrected_on_top", jobRequired: true },
} as const satisfies Record<string, Registration>;

export const EVENT_CATALOGUE = {
  timesheetSubmitted: { type: "TimesheetSubmitted", jobRequired: true },
  timesheetRejected: { type: "TimesheetRejected", jobRequired: true },
  reportRejected: { type: "ReportRejected", jobRequired: true },
  expenseRejected: { type: "ExpenseRejected", jobRequired: true },
  timesheetWithdrawn: { type: "TimesheetWithdrawn", jobRequired: true },
  reportWithdrawn: { type: "ReportWithdrawn", jobRequired: true },
  expenseWithdrawn: { type: "ExpenseWithdrawn", jobRequired: true },
  reportSubmitted: { type: "ReportSubmitted", jobRequired: true },
  expenseSubmitted: { type: "ExpenseSubmitted", jobRequired: true },
  issueSubmitted: { type: "IssueSubmitted", jobRequired: true },
  issueAcknowledged: { type: "IssueAcknowledged", jobRequired: true },
  issueInProgress: { type: "IssueInProgress", jobRequired: true },
  issueResolved: { type: "IssueResolved", jobRequired: true },
  issueClosed: { type: "IssueClosed", jobRequired: true },
  timesheetResubmitted: { type: "TimesheetResubmitted", jobRequired: true },
  reportResubmitted: { type: "ReportResubmitted", jobRequired: true },
  expenseResubmitted: { type: "ExpenseResubmitted", jobRequired: true },
  timesheetApproved: { type: "TimesheetApproved", jobRequired: true },
  reportApproved: { type: "ReportApproved", jobRequired: true },
  expenseApproved: { type: "ExpenseApproved", jobRequired: true },
  submissionCorrected: { type: "SubmissionCorrected", jobRequired: true },
} as const satisfies Record<string, Registration>;
