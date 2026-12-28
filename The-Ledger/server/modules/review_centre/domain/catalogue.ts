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
  submissionLimitReached: { type: "submission_limit_reached", jobRequired: true },
  reportSubmitted: { type: "report_submitted", jobRequired: true },
  reportPendingReview: { type: "report_pending_review", jobRequired: true },
  expenseSubmitted: { type: "expense_submitted", jobRequired: true },
  expensePendingReview: { type: "expense_pending_review", jobRequired: true },
  issueExpenseLinked: { type: "issue_expense_linked", jobRequired: true },
  issueSubmitted: { type: "issue_submitted", jobRequired: true },
} as const satisfies Record<string, Registration>;

export const EVENT_CATALOGUE = {
  timesheetSubmitted: { type: "TimesheetSubmitted", jobRequired: true },
  reportSubmitted: { type: "ReportSubmitted", jobRequired: true },
  expenseSubmitted: { type: "ExpenseSubmitted", jobRequired: true },
  issueSubmitted: { type: "IssueSubmitted", jobRequired: true },
} as const satisfies Record<string, Registration>;
