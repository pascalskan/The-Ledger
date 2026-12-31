// The audit entry types and event types this module owns (Phase 6a spec §7, §8). The use cases
// name them from here, so a type cannot be written that was not registered. Each job adds its own.

interface Registration {
  readonly type: string;
  readonly jobRequired: boolean;
}

export const AUDIT_CATALOGUE = {
  provisioned: { type: "client_portal_provisioned", jobRequired: false },
  deactivated: { type: "client_portal_deactivated", jobRequired: false },
  reactivated: { type: "client_portal_reactivated", jobRequired: false },
  scopeChanged: { type: "client_portal_scope_changed", jobRequired: false },
  accountChanged: { type: "client_portal_account_changed", jobRequired: false },
  linkRequested: { type: "client_portal_link_requested", jobRequired: false },
  sessionsEnded: { type: "client_portal_sessions_ended", jobRequired: false },
  passwordSet: { type: "client_portal_password_set", jobRequired: false },
  login: { type: "client_portal_login", jobRequired: false },
  logout: { type: "client_portal_logout", jobRequired: false },
  viewedDashboard: { type: "client_viewed_dashboard", jobRequired: false },
  viewedSite: { type: "client_viewed_site", jobRequired: false },
  viewedJob: { type: "client_viewed_job", jobRequired: false },
  jobSummaryChanged: { type: "client_job_summary_changed", jobRequired: false },
  crewNameChanged: { type: "client_crew_name_changed", jobRequired: false },
} as const satisfies Record<string, Registration>;

export const EVENT_CATALOGUE = {
  passwordLinkRequested: { type: "PortalPasswordLinkRequested", jobRequired: false },
  provisioned: { type: "ClientPortalProvisioned", jobRequired: false },
  deactivated: { type: "ClientPortalDeactivated", jobRequired: false },
  login: { type: "ClientPortalLogin", jobRequired: false },
} as const satisfies Record<string, Registration>;
