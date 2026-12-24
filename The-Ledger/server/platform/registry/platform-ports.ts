import type { UnitOfWork } from "../db/unit-of-work";
import { definePort } from "./ports";

// The ports the PLATFORM itself requires (Phase 1 section 5.6, OQ1-08). The platform defines the
// token and may not import a module (rule 8): the module that owns the data binds it, and the platform
// reaches the implementation through `Registries.platformPorts`, never through a module's Ports.get.

export type TenantStatus = "active" | "suspended" | "terminated";

export interface TenantStatusPort {
  /** The status of the unit's company, or null when there is no such company (UC-08). */
  getStatus(uow: UnitOfWork): Promise<TenantStatus | null>;
}

export const tenantStatusPort = definePort<TenantStatusPort>("platform.tenantStatus");

/** How the platform is named when it is recorded as a port's requirer. */
export const PLATFORM_REQUIRER = "platform";
