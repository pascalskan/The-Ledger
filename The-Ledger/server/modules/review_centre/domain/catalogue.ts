// The audit entry types and event types this module owns (Phase 4 spec §7, §8), those of part 4.1.
// The use cases name them from here, so a type cannot be written that was not registered.

interface Registration {
  readonly type: string;
  readonly jobRequired: boolean;
}

export const AUDIT_CATALOGUE = {
  timesheetPendingReview: { type: "timesheet_pending_review", jobRequired: true },
  submissionPendingReview: { type: "submission_pending_review", jobRequired: true },
  issueAcknowledged: { type: "issue_acknowledged", jobRequired: true },
  issueInProgress: { type: "issue_in_progress", jobRequired: true },
  issueResolved: { type: "issue_resolved", jobRequired: true },
  issueClosed: { type: "issue_closed", jobRequired: true },
  issueCeoClosed: { type: "issue_ceo_closed", jobRequired: true },
} as const satisfies Record<string, Registration>;

export const EVENT_CATALOGUE = {
  timesheetSubmitted: { type: "TimesheetSubmitted", jobRequired: true },
  issueAcknowledged: { type: "IssueAcknowledged", jobRequired: true },
  issueInProgress: { type: "IssueInProgress", jobRequired: true },
  issueResolved: { type: "IssueResolved", jobRequired: true },
  issueClosed: { type: "IssueClosed", jobRequired: true },
} as const satisfies Record<string, Registration>;
