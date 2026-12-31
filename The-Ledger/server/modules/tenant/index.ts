import { bind, tenantStatusPort, userAuthorityPort, type ModuleRegistration, type UnitOfWork } from "../../platform";
import { createTenantRouter } from "./api/router";
import * as configuration from "./application/configuration-service";
import { createTenantStatus } from "./application/ports/tenant-status.impl";
import * as queries from "./application/tenant-queries";
import { AUDIT_TYPES, EVENT_TYPES } from "./domain/catalogue";
import type { CompanyContact, PlanInfo, TenantInfo } from "./domain/tenant-info";
import { tenantRepository } from "./infrastructure/tenant-repository";

// The tenant module's public surface (Phase 1 spec §4.5). `admin.ts` is deliberately not part of it.

export type { ConfigurationView } from "./application/configuration-service";
export type { CompanyContact, PlanInfo, TenantInfo };

const dependencies = { repository: tenantRepository };

// For any module's unit of work. Each answers for the company of the unit's context only.
export const getTenantContext = (uow: UnitOfWork): Promise<TenantInfo> => queries.getTenantContext(dependencies, uow);
export const getPlan = (uow: UnitOfWork): Promise<PlanInfo> => queries.getPlan(dependencies, uow);
export const assertTenantActive = (uow: UnitOfWork): Promise<void> => queries.assertTenantActive(dependencies, uow);

/** The company's name, contact e-mail and phone, and nothing else. No role: the portal shows them. */
export const getCompanyContact = (uow: UnitOfWork): Promise<CompanyContact> =>
  queries.getCompanyContact(dependencies, uow);

/** For the CEO of the unit's own company. Changing it is the `/tenant` router's alone. */
export const getTenantConfiguration = (uow: UnitOfWork) => configuration.getTenantConfiguration(dependencies, uow);

const registrations = (types: Readonly<Record<string, string>>) =>
  Object.values(types).map((type) => ({ type, jobRequired: false }));

export const tenantModule: ModuleRegistration = {
  name: "tenant",
  apiRouters: {
    "/tenant": (deps) => {
      const userAuthority = deps.ports.get(userAuthorityPort);
      return createTenantRouter(deps, {
        get: getTenantConfiguration,
        update: (uow, input) =>
          configuration.updateTenantConfiguration({ ...dependencies, userAuthority }, uow, input),
      });
    },
  },
  auditEntryTypes: registrations(AUDIT_TYPES),
  producesEvents: registrations(EVENT_TYPES),
  requiresPorts: [userAuthorityPort],
  providesPorts: [bind(tenantStatusPort, () => createTenantStatus(tenantRepository))],
};
