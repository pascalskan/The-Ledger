import type { ModuleRegistration, UnitOfWork } from "../../platform";
import * as configuration from "./application/configuration-service";
import { AUDIT_TYPES, EVENT_TYPES } from "./domain/catalogue";
import { tenantRepository } from "./infrastructure/tenant-repository";

// The tenant module's public surface (Phase 1 spec §4.5). `admin.ts` is deliberately not part of it.

export type {
  ConfigurationView,
  UpdateConfigurationInput,
  UpdateConfigurationResult,
} from "./application/configuration-service";

const dependencies = { repository: tenantRepository };

/** For the CEO of the unit's own company. */
export const updateTenantConfiguration = (uow: UnitOfWork, input: configuration.UpdateConfigurationInput) =>
  configuration.updateTenantConfiguration(dependencies, uow, input);
export const getTenantConfiguration = (uow: UnitOfWork) => configuration.getTenantConfiguration(dependencies, uow);

const registrations = (types: Readonly<Record<string, string>>) =>
  Object.values(types).map((type) => ({ type, jobRequired: false }));

export const tenantModule: ModuleRegistration = {
  name: "tenant",
  auditEntryTypes: registrations(AUDIT_TYPES),
  producesEvents: registrations(EVENT_TYPES),
};
