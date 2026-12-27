import { NotFoundError, type ExecutionContext, type UnitOfWork } from "../../../platform";
import { AUDIT_TYPES } from "../domain/catalogue";
import { EmailAddress, PhoneNumber } from "../domain/contact-details";
import { RefusedError, SiteArchivedError } from "../domain/errors";
import { parseContactId, parseSiteId, type ContactId, type SiteId } from "../domain/ids";
import type { SiteContactRecord, SiteRecord } from "../domain/records";
import type { SiteContactChange } from "../domain/repositories";
import { ContactName, ContactRole, parseContactKind, type ContactKind } from "../domain/site";
import { contactView, type SiteContactView } from "./contact-view";
import { actorWith, command, MANAGERS, type Actor, type OperationalDependencies } from "./context";
import { createContactBody, fieldsOf, updateContactBody } from "./inputs";
import { changeableSite, lockedSite } from "./site-service";

// UC3-09 to 11: a site's contacts. The right and the lock are the site's.

/** Each of these writes `site_updated`: field names and the contact's id, never a value (§4.8). */
function record(uow: UnitOfWork, site: SiteRecord, contactId: ContactId, changedFields: readonly string[]) {
  return uow.audit.append({
    entryType: AUDIT_TYPES.siteUpdated,
    sourceObjectType: "Site",
    sourceObjectId: site.siteId,
    siteId: site.siteId,
    clientId: site.clientId,
    newValue: { contactId, changedFields: [...changedFields] },
  });
}

async function written(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  actor: Actor,
  contactId: ContactId,
): Promise<SiteContactView> {
  const contact = await deps.contacts.findContact(uow, actor.scope, contactId);
  if (contact === null) throw new Error("The contact just written cannot be read");
  return contactView(contact);
}

export async function addContact(
  deps: OperationalDependencies,
  context: ExecutionContext,
  site: unknown,
  input: unknown,
): Promise<{ readonly contact: SiteContactView; readonly created: boolean }> {
  const actor = actorWith(context, MANAGERS);
  const siteId = parseSiteId(site);
  const fields = fieldsOf(createContactBody, input);
  const contact = {
    contactId: parseContactId(fields.contactId),
    siteId,
    kind: parseContactKind(fields.kind),
    name: new ContactName(fields.name),
    role: fields.role == null ? null : new ContactRole(fields.role),
    phone: fields.phone == null ? null : new PhoneNumber(fields.phone),
    email: fields.email == null ? null : new EmailAddress(fields.email),
    createdBy: actor.userId,
  };
  return command(deps, context, MANAGERS, async (uow) => {
    const held = await deps.sites.lockSite(uow, siteId, "no_key_update");
    const find = () => deps.contacts.findContact(uow, actor.scope, contact.contactId);
    /** §4.11: the same creator and site is a repeat. */
    const repeat = (found: SiteContactRecord) => {
      if (found.createdBy !== actor.userId || found.siteId !== siteId) throw new RefusedError("ID_IN_USE");
      return { contact: contactView(found), created: false };
    };
    const existing = await find();
    // An id used for something else is told first (§4.11); then a site that was not there to lock.
    const answer = existing === null ? null : repeat(existing);
    if (!held) throw new NotFoundError();
    if (answer !== null) return answer;

    // The site is locked above; this reads it and asks the right.
    const parent = await changeableSite(deps, uow, actor, siteId);
    if (parent.status === "archived") throw new SiteArchivedError();

    const inserted = await deps.contacts.insertContact(uow, contact);
    const row = await find();
    if (row === null) throw new Error("The contact just written cannot be read");
    if (!inserted) return repeat(row);
    const set = (["kind", "name", "role", "phone", "email"] as const).filter((name) => contact[name] !== null);
    await record(uow, parent, contact.contactId, set);
    return { contact: contactView(row), created: true };
  });
}

/** For a child (§5): the site, the right on it, then the contact under it. */
async function lockedContact(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  actor: Actor,
  siteId: SiteId,
  contactId: ContactId,
) {
  const site = await lockedSite(deps, uow, actor, siteId);
  const contact = await deps.contacts.findContact(uow, actor.scope, contactId);
  if (contact === null || contact.siteId !== siteId) throw new NotFoundError();
  return { site, contact };
}

export async function updateContact(
  deps: OperationalDependencies,
  context: ExecutionContext,
  site: unknown,
  id: unknown,
  input: unknown,
): Promise<SiteContactView> {
  const actor = actorWith(context, MANAGERS);
  const siteId = parseSiteId(site);
  const contactId = parseContactId(id);
  const fields = fieldsOf(updateContactBody, input);
  const optional = <T>(raw: string | null | undefined, make: (value: string) => T): T | null | undefined =>
    raw === undefined ? undefined : raw === null ? null : make(raw);
  const asked = {
    kind: fields.kind === undefined ? undefined : parseContactKind(fields.kind),
    name: fields.name === undefined ? undefined : new ContactName(fields.name),
    role: optional(fields.role, (value) => new ContactRole(value)),
    phone: optional(fields.phone, (value) => new PhoneNumber(value)),
    email: optional(fields.email, (value) => new EmailAddress(value)),
  } satisfies SiteContactChange;
  return command(deps, context, MANAGERS, async (uow) => {
    const { site: parent, contact } = await lockedContact(deps, uow, actor, siteId, contactId);
    const text = (value: ContactKind | { value: string } | null) =>
      typeof value === "string" || value === null ? value : value.value;
    const names = (Object.keys(asked) as (keyof typeof asked)[]).filter((name) => {
      const value = asked[name];
      return value !== undefined && text(value) !== contact[name];
    });
    if (names.length === 0) return contactView(contact);
    if (parent.status === "archived") throw new SiteArchivedError();
    if (contact.removedAt !== null) throw new RefusedError("INVALID_TRANSITION");
    const change: SiteContactChange = Object.fromEntries(names.map((name) => [name, asked[name]]));
    await deps.contacts.updateContact(uow, actor.scope, contactId, change);
    await record(uow, parent, contactId, names);
    return written(deps, uow, actor, contactId);
  });
}

export async function removeContact(
  deps: OperationalDependencies,
  context: ExecutionContext,
  site: unknown,
  id: unknown,
): Promise<SiteContactView> {
  const actor = actorWith(context, MANAGERS);
  const siteId = parseSiteId(site);
  const contactId = parseContactId(id);
  return command(deps, context, MANAGERS, async (uow) => {
    const { site: parent, contact } = await lockedContact(deps, uow, actor, siteId, contactId);
    // A removed contact answers as it is (UC3-11).
    if (contact.removedAt !== null) return contactView(contact);
    if (parent.status === "archived") throw new SiteArchivedError();
    await deps.contacts.removeContact(uow, actor.scope, contactId, actor.userId);
    await record(uow, parent, contactId, ["removed"]);
    return written(deps, uow, actor, contactId);
  });
}
