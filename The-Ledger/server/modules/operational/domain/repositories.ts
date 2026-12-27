import type { Scope } from "./access-policy";
import type { BillingAddress, ClientName, ClientStatus, PaymentTermsDays } from "./client";
import type { EmailAddress, PhoneNumber } from "./contact-details";
import type { ClientId, ContactId, SiteId, UserId } from "./ids";
import type {
  AccessNotes,
  Address,
  ContactKind,
  ContactName,
  ContactRole,
  Coordinates,
  SiteName,
  SiteStatus,
  SiteType,
  AddressFields,
} from "./site";
import type {
  ClientRecord,
  PmProfileRecord,
  PreviousAddressRecord,
  SiteContactRecord,
  SiteContextRecord,
  SiteRecord,
  WorkerProfileRecord,
} from "./records";
import type { Classification, ProfileLabel } from "./worker";

// The operational module's data access, pay rates excepted (`rate-repository.ts`). `Unit` is the
// caller's unit of work (domain code cannot name the platform's types). No method takes a company:
// it is the one in the unit's context.
//
// Every read, list and update takes the scope of the access policy (§4.3). A row the scope does not
// reach is not there: a read answers null or leaves it out. An update says nothing about the right to
// change, which the caller has decided from the row it read; it throws unless it writes exactly one
// row.
//
// An insert writes nothing and answers false if the id is already there (§4.11): no unique
// violation is raised. A lock of a row that is not there locks nothing.
//
// Lock order (§4.10): the acting user, client, site, job, worker profiles by ascending user id,
// assignment, shift. A lock is never upgraded.

/** `FOR SHARE` or `FOR NO KEY UPDATE`. */
export type RowLock = "share" | "no_key_update";

export interface NewClient {
  readonly clientId: ClientId;
  readonly name: ClientName;
  readonly email: EmailAddress | null;
  readonly phone: PhoneNumber | null;
  readonly billingAddress: BillingAddress | null;
  readonly paymentTermsDays: PaymentTermsDays | null;
  readonly createdBy: UserId;
}

export interface NewSite {
  readonly siteId: SiteId;
  readonly clientId: ClientId;
  readonly name: SiteName;
  readonly address: Address;
  readonly siteType: SiteType;
  readonly assignedPmId: UserId | null;
  readonly accessNotes: AccessNotes | null;
  readonly coordinates: Coordinates | null;
  readonly createdBy: UserId;
}

export interface NewSiteContact {
  readonly contactId: ContactId;
  readonly siteId: SiteId;
  readonly kind: ContactKind;
  readonly name: ContactName;
  readonly role: ContactRole | null;
  readonly phone: PhoneNumber | null;
  readonly email: EmailAddress | null;
  readonly createdBy: UserId;
}

export interface NewWorkerProfile {
  readonly userId: UserId;
  readonly classification: Classification;
  readonly profileLabel: ProfileLabel | null;
  readonly createdBy: UserId;
}

export interface NewPmProfile {
  readonly userId: UserId;
  readonly profileLabel: ProfileLabel | null;
  readonly createdBy: UserId;
}

// In a change, a field left out is kept and `null` clears it.

export interface ClientChange {
  readonly name?: ClientName;
  readonly status?: ClientStatus;
  readonly email?: EmailAddress | null;
  readonly phone?: PhoneNumber | null;
  readonly billingAddress?: BillingAddress | null;
  readonly paymentTermsDays?: PaymentTermsDays | null;
}

export interface SiteChange {
  readonly name?: SiteName;
  readonly address?: Address;
  readonly siteType?: SiteType;
  readonly status?: Exclude<SiteStatus, "archived">;
  readonly assignedPmId?: UserId | null;
  readonly accessNotes?: AccessNotes | null;
  readonly coordinates?: Coordinates | null;
}

export interface SiteContactChange {
  readonly kind?: ContactKind;
  readonly name?: ContactName;
  readonly role?: ContactRole | null;
  readonly phone?: PhoneNumber | null;
  readonly email?: EmailAddress | null;
}

export interface SiteFilter {
  readonly clientId?: ClientId;
  readonly status?: SiteStatus;
  readonly assignedPmId?: UserId;
  /** Sites not archived whose PM is one of these (`managerUnavailable`, §5.7). */
  readonly unavailablePmIds?: readonly UserId[];
}

export interface ProfileChange {
  readonly classification?: Classification;
  readonly profileLabel?: ProfileLabel | null;
}

/** The place in a list of previous addresses: the database's text of the time, to the microsecond. */
export interface AddressPosition {
  readonly replacedAt: string;
  readonly addressId: string;
}

export type ReplacedAddress =
  | { readonly clientId: ClientId; readonly billingAddress: string; readonly replacedBy: UserId }
  | { readonly siteId: SiteId; readonly address: AddressFields; readonly replacedBy: UserId };

// Lists by id come in ascending order, after the id given.

// Each lock answers whether it locked a row. A row that was not there to lock may appear to the next
// read, unlocked: the caller treats it as not there.
export interface ClientRepository<Unit> {
  insertClient(unit: Unit, client: NewClient): Promise<boolean>;
  lockClient(unit: Unit, clientId: ClientId, lock: RowLock): Promise<boolean>;
  findClient(unit: Unit, scope: Scope, clientId: ClientId): Promise<ClientRecord | null>;
  listClients(
    unit: Unit,
    scope: Scope,
    filter: { readonly status?: ClientStatus },
    after: ClientId | null,
    limit: number,
  ): Promise<ClientRecord[]>;
  updateClient(unit: Unit, scope: Scope, clientId: ClientId, change: ClientChange): Promise<void>;
}

export interface SiteRepository<Unit> {
  insertSite(unit: Unit, site: NewSite): Promise<boolean>;
  lockSite(unit: Unit, siteId: SiteId, lock: RowLock): Promise<boolean>;
  findSite(unit: Unit, scope: Scope, siteId: SiteId): Promise<SiteRecord | null>;
  listSites(unit: Unit, scope: Scope, filter: SiteFilter, after: SiteId | null, limit: number): Promise<SiteRecord[]>;
  /** The PMs named on sites that are not archived, each once. */
  listSitePmIds(unit: Unit, scope: Scope): Promise<UserId[]>;
  updateSite(unit: Unit, scope: Scope, siteId: SiteId, change: SiteChange): Promise<void>;
  /** UC3-08: the one way to `archived`, which is final. The caller holds the site's lock. */
  archiveSite(unit: Unit, scope: Scope, siteId: SiteId, archivedBy: UserId): Promise<void>;
  /** What the public functions answer (§4.9), in no particular order. Unknown ids are absent. */
  readSiteContexts(unit: Unit, scope: Scope, siteIds: readonly SiteId[]): Promise<SiteContextRecord[]>;
}

/** Contacts are part of the site: the caller holds the site's lock. */
export interface SiteContactRepository<Unit> {
  insertContact(unit: Unit, contact: NewSiteContact): Promise<boolean>;
  /** By id alone, whatever its site: the caller compares `siteId` (§4.11). */
  findContact(unit: Unit, scope: Scope, contactId: ContactId): Promise<SiteContactRecord | null>;
  /** Every contact of the site, removed ones included, in id order. */
  listContacts(unit: Unit, scope: Scope, siteId: SiteId): Promise<SiteContactRecord[]>;
  updateContact(unit: Unit, scope: Scope, contactId: ContactId, change: SiteContactChange): Promise<void>;
  removeContact(unit: Unit, scope: Scope, contactId: ContactId, removedBy: UserId): Promise<void>;
}

/** T3-13. Rows are only ever added. Lists are newest first, after the position given. */
export interface PreviousAddressRepository<Unit> {
  insertPreviousAddress(unit: Unit, replaced: ReplacedAddress): Promise<void>;
  listPreviousAddresses(
    unit: Unit,
    scope: Scope,
    of: { readonly clientId: ClientId } | { readonly siteId: SiteId },
    after: AddressPosition | null,
    limit: number,
  ): Promise<PreviousAddressRecord[]>;
}

export interface WorkerProfileRepository<Unit> {
  insertWorkerProfile(unit: Unit, profile: NewWorkerProfile): Promise<boolean>;
  lockWorkerProfile(unit: Unit, userId: UserId, lock: RowLock): Promise<boolean>;
  /** Several in one statement, taken in ascending order (§4.10). Answers how many there were to lock. */
  lockWorkerProfiles(unit: Unit, userIds: readonly UserId[], lock: RowLock): Promise<number>;
  findWorkerProfile(unit: Unit, scope: Scope, userId: UserId): Promise<WorkerProfileRecord | null>;
  listWorkerProfiles(unit: Unit, scope: Scope, after: UserId | null, limit: number): Promise<WorkerProfileRecord[]>;
  /** The profiles among at most one page of users, in no particular order. */
  findWorkerProfiles(unit: Unit, scope: Scope, userIds: readonly UserId[]): Promise<WorkerProfileRecord[]>;
  updateWorkerProfile(unit: Unit, scope: Scope, userId: UserId, change: ProfileChange): Promise<void>;
}

export interface PmProfileRepository<Unit> {
  insertPmProfile(unit: Unit, profile: NewPmProfile): Promise<boolean>;
  lockPmProfile(unit: Unit, userId: UserId): Promise<boolean>;
  findPmProfile(unit: Unit, scope: Scope, userId: UserId): Promise<PmProfileRecord | null>;
  findPmProfiles(unit: Unit, scope: Scope, userIds: readonly UserId[]): Promise<PmProfileRecord[]>;
  updatePmProfile(unit: Unit, scope: Scope, userId: UserId, profileLabel: ProfileLabel | null): Promise<void>;
}
