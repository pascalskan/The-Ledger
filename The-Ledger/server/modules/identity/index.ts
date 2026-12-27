import { bind, userAuthorityPort, type ModuleRegistration, type UnitOfWork } from "../../platform";
import * as directory from "./application/directory";
import { archivedEquipmentPort, archivedWorkPort } from "./application/ports";
import { identitySubscribers } from "./application/subscribers";
import { createUserAuthority } from "./application/user-authority";
import { createCoreDependencies, createWorkerDependencies } from "./dependencies";
import { AUDIT_TYPES, EVENT_TYPES } from "./domain/catalogue";
import { userRepository } from "./infrastructure/user-repository";

// The identity module's public surface (Phase 2 spec §4.10). `admin.ts` is deliberately not part
// of it. Not in the registry yet.

export { archivedEquipmentPort, archivedWorkPort };
export type { ArchivedEquipment, ArchivedEquipmentPort, ArchivedWork, ArchivedWorkPort, PortList } from "./application/ports";
export type { ActiveUserQuery } from "./application/directory";
export type { ActiveUser, NamedUser, UserContextRecord } from "./domain/records";
export type { DoctrineRole, UserStatus } from "./domain/user";
export { InvalidValueError } from "./domain/errors";

const dependencies = { users: userRepository };

// For any module's unit of work. Each answers for the company of the unit's context only.
export const getUserContext = (uow: UnitOfWork, userId: string) =>
  directory.getUserContext(dependencies, uow, userId);
export const getUserContexts = (uow: UnitOfWork, userIds: readonly string[]) =>
  directory.getUserContexts(dependencies, uow, userIds);
export const getDisplayNames = (uow: UnitOfWork, userIds: readonly string[]) =>
  directory.getDisplayNames(dependencies, uow, userIds);
/** For a human actor only. */
export const listActiveUsers = (uow: UnitOfWork, query: directory.ActiveUserQuery) =>
  directory.listActiveUsers(dependencies, uow, query);

const registrations = (types: Readonly<Record<string, string>>) =>
  Object.values(types).map((type) => ({ type, jobRequired: false }));

export interface IdentityModuleOptions {
  /** Set from Phase 3: start-up then fails without a provider of `identity.archivedWork`. */
  readonly requireArchivedWork?: boolean;
  /** Set from Phase 4a, for `identity.archivedEquipment`. */
  readonly requireArchivedEquipment?: boolean;
}

export function createIdentityModule(options: IdentityModuleOptions = {}): ModuleRegistration {
  const { requireArchivedWork = false, requireArchivedEquipment = false } = options;
  const ports = [
    { token: archivedWorkPort, required: requireArchivedWork },
    { token: archivedEquipmentPort, required: requireArchivedEquipment },
  ];
  return {
    name: "identity",
    auditEntryTypes: registrations(AUDIT_TYPES),
    producesEvents: registrations(EVENT_TYPES),
    capabilities: ["auth", "email"],
    requiresPorts: ports.filter((port) => port.required).map((port) => port.token),
    optionalPorts: ports.filter((port) => !port.required).map((port) => port.token),
    providesPorts: [
      bind(userAuthorityPort, (deps) => createUserAuthority(createCoreDependencies(deps.logger))),
    ],
    subscribers: (deps) => identitySubscribers(createWorkerDependencies(deps)),
  };
}
