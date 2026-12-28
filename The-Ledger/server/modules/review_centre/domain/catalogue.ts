// The audit entry types and event types this module owns (Phase 4 spec §7, §8), those of part 4.1.
// The use cases name them from here, so a type cannot be written that was not registered.

interface Registration {
  readonly type: string;
  readonly jobRequired: boolean;
}

export const AUDIT_CATALOGUE = {
  timesheetPendingReview: { type: "timesheet_pending_review", jobRequired: true },
  submissionPendingReview: { type: "submission_pending_review", jobRequired: true },
} as const satisfies Record<string, Registration>;

export const EVENT_CATALOGUE = {
  timesheetSubmitted: { type: "TimesheetSubmitted", jobRequired: true },
} as const satisfies Record<string, Registration>;
