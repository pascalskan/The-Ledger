// The audit entry types and event types this module owns (Phase 1 spec §7.1, §8.1, §8.5). The
// use cases name them from here, so a type cannot be written that was not registered.

export const AUDIT_TYPES = {
  provisioned: "tenant_provisioned",
  suspended: "tenant_suspended",
  reactivated: "tenant_reactivated",
  terminated: "tenant_terminated",
  planChanged: "tenant_plan_changed",
  configurationUpdated: "tenant_configuration_updated",
} as const;

export const EVENT_TYPES = {
  provisioned: "TenantProvisioned",
  suspended: "TenantSuspended",
  reactivated: "TenantReactivated",
  terminated: "TenantTerminated",
  configurationUpdated: "TenantConfigurationUpdated",
  planChanged: "TenantPlanChanged",
} as const;
