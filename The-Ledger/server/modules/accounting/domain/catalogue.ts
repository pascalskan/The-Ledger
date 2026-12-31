// The audit entry types and event types this module owns (Phase 6 specification §7, §8). The use cases
// name them from here, so a type cannot be written that was not registered.

interface Registration {
  readonly type: string;
  readonly jobRequired: boolean;
}

export const AUDIT_CATALOGUE = {
  providerEnabled: { type: "accounting_provider_enabled", jobRequired: false },
  providerDisabled: { type: "accounting_provider_disabled", jobRequired: false },
  providerDefaultChanged: { type: "accounting_provider_default_changed", jobRequired: false },
  settingsUpdated: { type: "accounting_settings_updated", jobRequired: false },
  syncRequested: { type: "accounting_sync_requested", jobRequired: false },
  requestEnded: { type: "accounting_sync_request_ended", jobRequired: false },
  queued: { type: "accounting_sync_queued", jobRequired: true },
  queueChanged: { type: "accounting_sync_queue_changed", jobRequired: true },
  syncStarted: { type: "accounting_sync_started", jobRequired: true },
  syncSucceeded: { type: "accounting_sync_succeeded", jobRequired: true },
  syncFailed: { type: "accounting_sync_failed", jobRequired: true },
  outcomeUnknown: { type: "accounting_sync_outcome_unknown", jobRequired: true },
  lateAnswer: { type: "accounting_sync_late_answer", jobRequired: true },
  syncBlocked: { type: "accounting_sync_blocked", jobRequired: true },
  recordedByHand: { type: "accounting_sync_recorded_by_hand", jobRequired: true },
  retryQueued: { type: "accounting_sync_retry_queued", jobRequired: true },
  excluded: { type: "accounting_sync_excluded", jobRequired: true },
  included: { type: "accounting_sync_included", jobRequired: true },
  correctionRequired: { type: "accounting_sync_correction_required", jobRequired: true },
  correctionSucceeded: { type: "accounting_sync_correction_succeeded", jobRequired: true },
  correctionFailed: { type: "accounting_sync_correction_failed", jobRequired: true },
} as const satisfies Record<string, Registration>;

export const EVENT_CATALOGUE = {
  syncRequested: { type: "AccountingSyncRequested", jobRequired: false },
  syncSucceeded: { type: "AccountingSyncSucceeded", jobRequired: true },
  syncFailed: { type: "AccountingSyncFailed", jobRequired: true },
  retryQueued: { type: "AccountingSyncRetryQueued", jobRequired: true },
} as const satisfies Record<string, Registration>;
