import type { UnitOfWork, UserAuthorityPort } from "../../../platform";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import {
  InvalidValueError,
  NotAuthorisedError,
  TenantNotActiveError,
  TenantNotFoundError,
} from "../domain/errors";
import type { Company, Configuration } from "../domain/records";
import type { ConfigurationChanges, TenantRepository } from "../domain/tenant-repository";
import { Address, ContactEmail, ContactPhone, LegalName, WebsiteUrl } from "../domain/values";
import { assertCeoOfOwnCompany } from "./authority";

// For the API layer, which maps them and may not import the domain.
export { InvalidValueError, NotAuthorisedError, TenantNotActiveError, TenantNotFoundError };

// UC-06 UpdateTenantConfiguration and UC-07 GetTenantConfiguration (Phase 1 spec §5.3, §7.1, §8.3).
// The company is the context's: neither takes one as input.

/** A missing field is left alone; null clears a field that may be empty. */
export interface UpdateConfigurationInput {
  readonly legalName?: string;
  readonly address?: string | null;
  readonly contactEmail?: string | null;
  readonly contactPhone?: string | null;
  readonly website?: string | null;
}

/** What the configuration API answers with (§6.2). The currency and demo flag are read only. */
export interface ConfigurationView extends Configuration {
  readonly isDemo: boolean;
}

export interface UpdateConfigurationResult {
  readonly changed: boolean;
  readonly configuration: ConfigurationView;
}

interface ConfigurationDependencies {
  readonly repository: TenantRepository<UnitOfWork>;
}

interface UpdateDependencies extends ConfigurationDependencies {
  /** Required: no path changes the configuration without confirming the actor in the same unit. */
  readonly userAuthority: UserAuthorityPort;
}

type Field = keyof ConfigurationChanges;

const view = (company: Company, configuration: Configuration): ConfigurationView => ({
  ...configuration,
  isDemo: company.isDemo,
});

function requireActive(company: Company): void {
  if (company.status !== "active") throw new TenantNotActiveError(company.status);
}

const clearable = <T>(raw: string | null | undefined, build: (value: string) => T): T | null | undefined =>
  raw === undefined || raw === null ? raw : build(raw);

/** The value objects of the submitted fields, in the order the specification lists them. */
function readChanges(input: UpdateConfigurationInput): ConfigurationChanges {
  const changes: ConfigurationChanges = {
    legalName: input.legalName === undefined ? undefined : new LegalName(input.legalName),
    address: clearable(input.address, (value) => new Address(value)),
    contactEmail: clearable(input.contactEmail, (value) => new ContactEmail(value)),
    contactPhone: clearable(input.contactPhone, (value) => new ContactPhone(value)),
    website: clearable(input.website, (value) => new WebsiteUrl(value)),
  };
  if (Object.values(changes).every((value) => value === undefined)) {
    throw new InvalidValueError("configuration", "required", "Enter a value.");
  }
  return changes;
}

export async function updateTenantConfiguration(
  { repository, userAuthority }: UpdateDependencies,
  uow: UnitOfWork,
  input: UpdateConfigurationInput,
): Promise<UpdateConfigurationResult> {
  const { actor, companyId } = uow.context;
  assertCeoOfOwnCompany(uow.context);
  // The check above admits users only; this tells the compiler.
  if (actor.kind !== "user") throw new Error("unreachable");
  const changes = readChanges(input);

  // The status is read under the lock: a suspension committed before it is seen here, and one
  // started later waits for this unit.
  const locked = await repository.lockForConfigurationUpdate(uow);
  if (locked === null) throw new TenantNotFoundError();
  requireActive(locked.company);
  // The token's role, confirmed under the actor's row lock: after the status, so nothing is asked
  // for a suspended company, and before the comparison, so a request that changes nothing is
  // refused too.
  await userAuthority.lockAndConfirm(uow, ["ceo"]);

  const stored = locked.configuration;
  const changedFields = (Object.keys(changes) as Field[]).filter((field) => {
    const value = changes[field];
    return value !== undefined && (value === null ? null : value.value) !== stored[field];
  });
  if (changedFields.length === 0) return { changed: false, configuration: view(locked.company, stored) };

  const saved = await repository.saveConfiguration(
    uow,
    Object.fromEntries(changedFields.map((field) => [field, changes[field]])) as ConfigurationChanges,
    actor.userId,
  );
  const valuesOf = (configuration: Configuration) =>
    Object.fromEntries(changedFields.map((field) => [field, configuration[field]]));
  await uow.audit.append({
    entryType: AUDIT_TYPES.configurationUpdated,
    sourceObjectType: "TenantConfiguration",
    sourceObjectId: companyId,
    previousValue: valuesOf(stored),
    newValue: valuesOf(saved),
    metadata: { changedFields },
  });
  // Field names only: the payload is copied into the permanent event log.
  await uow.events.record({
    eventType: EVENT_TYPES.configurationUpdated,
    sourceObjectType: "TenantConfiguration",
    sourceObjectId: companyId,
    payload: { companyId, changedFields },
  });

  return { changed: true, configuration: view(locked.company, saved) };
}

export async function getTenantConfiguration(
  { repository }: ConfigurationDependencies,
  uow: UnitOfWork,
): Promise<ConfigurationView> {
  assertCeoOfOwnCompany(uow.context);
  const found = await repository.readConfiguration(uow);
  if (found === null) throw new TenantNotFoundError();
  requireActive(found.company);
  return view(found.company, found.configuration);
}
