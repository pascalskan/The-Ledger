import type { SiteContactRecord } from "../domain/records";
import type { ContactKind } from "../domain/site";

export interface SiteContactView {
  readonly contactId: string;
  readonly kind: ContactKind;
  readonly name: string;
  readonly role: string | null;
  readonly phone: string | null;
  readonly email: string | null;
  readonly removedAt: Date | null;
}

export const contactView = (contact: SiteContactRecord): SiteContactView => ({
  contactId: contact.contactId,
  kind: contact.kind,
  name: contact.name,
  role: contact.role,
  phone: contact.phone,
  email: contact.email,
  removedAt: contact.removedAt,
});
