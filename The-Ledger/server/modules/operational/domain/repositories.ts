import type { BillingAddress, ClientName, PaymentTermsDays } from "./client";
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
  SiteType,
} from "./site";
import type { Classification, ProfileLabel } from "./worker";

// The operational module's data access, pay rates excepted (`rate-repository.ts`). `Unit` is the
// caller's unit of work (domain code cannot name the platform's types). No method takes a company:
// it is the one in the unit's context.
//
// Only inserts and locks are here. Reads, lists and updates take the scope value of the access
// policy (§4.3) and are added with it.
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

export interface ClientRepository<Unit> {
  insertClient(unit: Unit, client: NewClient): Promise<boolean>;
  lockClient(unit: Unit, clientId: ClientId, lock: RowLock): Promise<void>;
}

export interface SiteRepository<Unit> {
  insertSite(unit: Unit, site: NewSite): Promise<boolean>;
  lockSite(unit: Unit, siteId: SiteId, lock: RowLock): Promise<void>;
}

/** Contacts are part of the site: the caller holds the site's lock. */
export interface SiteContactRepository<Unit> {
  insertContact(unit: Unit, contact: NewSiteContact): Promise<boolean>;
}

export interface WorkerProfileRepository<Unit> {
  insertWorkerProfile(unit: Unit, profile: NewWorkerProfile): Promise<boolean>;
  lockWorkerProfile(unit: Unit, userId: UserId, lock: RowLock): Promise<void>;
}

export interface PmProfileRepository<Unit> {
  insertPmProfile(unit: Unit, profile: NewPmProfile): Promise<boolean>;
  lockPmProfile(unit: Unit, userId: UserId): Promise<void>;
}
