import type { ClientStatus } from "./client";
import type { ClientId, ContactId, SiteId, UserId } from "./ids";
import type { AddressFields, ContactKind, SiteStatus, SiteType } from "./site";
import type { Classification } from "./worker";

// What the repositories read. Stored text is returned as it is, not rebuilt as a value object.
// No record here holds money but `paymentTermsDays`, which is commercial (CEO and PM only); pay
// rates are apart (`rate.ts`, `rate-repository.ts`). No record holds a staff name (D-19).

export interface ClientRecord {
  readonly clientId: ClientId;
  readonly name: string;
  readonly status: ClientStatus;
  readonly email: string | null;
  readonly phone: string | null;
  readonly billingAddress: string | null;
  readonly paymentTermsDays: number | null;
  readonly createdBy: UserId;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  /** The scope's person is the PM of a site of this client that is not archived (§4.3). */
  readonly hasCurrentSiteOfActor: boolean;
}

export interface SiteRecord {
  readonly siteId: SiteId;
  readonly clientId: ClientId;
  readonly name: string;
  readonly address: AddressFields;
  readonly siteType: SiteType;
  readonly status: SiteStatus;
  readonly assignedPmId: UserId | null;
  readonly accessNotes: string | null;
  readonly coordinates: { readonly latitude: number; readonly longitude: number } | null;
  readonly archivedAt: Date | null;
  readonly archivedBy: UserId | null;
  readonly createdBy: UserId;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface SiteContactRecord {
  readonly contactId: ContactId;
  readonly siteId: SiteId;
  readonly kind: ContactKind;
  readonly name: string;
  readonly role: string | null;
  readonly phone: string | null;
  readonly email: string | null;
  readonly removedAt: Date | null;
  readonly removedBy: UserId | null;
  readonly createdBy: UserId;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface WorkerProfileRecord {
  readonly userId: UserId;
  readonly classification: Classification;
  readonly profileLabel: string | null;
  readonly createdBy: UserId;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface PmProfileRecord {
  readonly userId: UserId;
  readonly profileLabel: string | null;
  readonly createdBy: UserId;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface SiteContextRecord {
  readonly siteId: SiteId;
  readonly status: SiteStatus;
  readonly assignedPmId: UserId | null;
}

/** An old address: a client's billing address or a site's address. */
export type PreviousAddressRecord = {
  readonly addressId: string;
  readonly replacedBy: UserId;
  readonly replacedAt: Date;
  /** `replacedAt` as text to the microsecond, for the cursor (§6.5). */
  readonly position: string;
} & ({ readonly billingAddress: string } | { readonly address: AddressFields });
