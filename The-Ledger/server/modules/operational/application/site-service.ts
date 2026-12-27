import {
  buildPage,
  decodeCursor,
  ForbiddenError,
  NotFoundError,
  parsePageQuery,
  type ExecutionContext,
  type Page,
  type UnitOfWork,
} from "../../../platform";
import { z } from "zod";
import { mayChangeClient, mayChangeSite, type Scope } from "../domain/access-policy";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import { InvalidValueError, RefusedError, SiteArchivedError } from "../domain/errors";
import { parseClientId, parseSiteId, parseUserId, type SiteId, type UserId } from "../domain/ids";
import type { SiteRecord } from "../domain/records";
import type { SiteChange, SiteFilter } from "../domain/repositories";
import {
  AccessNotes,
  Address,
  Coordinates,
  parseSiteStatus,
  parseSiteType,
  planSiteStatus,
  SiteName,
  type AddressFields,
  type SiteStatus,
  type SiteType,
} from "../domain/site";
import { actorWith, CEO_ONLY, command, MANAGERS, type Actor, type OperationalDependencies } from "./context";
import { contactView, type SiteContactView } from "./contact-view";
import { assertMayManage } from "./eligibility";
import { createSiteBody, fieldsOf, siteListQuery, sitePmBody, statusBody, updateSiteBody } from "./inputs";
import { personRefs, userContexts, type PersonRef } from "./people";

// UC3-04 to 07 and Q3-03, 04: sites. A PM changes the sites assigned to them (§4.3).

export interface SiteView {
  readonly siteId: string;
  readonly clientId: string;
  readonly name: string;
  readonly address: AddressFields;
  readonly siteType: SiteType;
  readonly status: SiteStatus;
  readonly assignedPm: PersonRef | null;
  readonly accessNotes: string | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly archivedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

async function views(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  sites: readonly SiteRecord[],
): Promise<SiteView[]> {
  const person = await personRefs(deps.users, uow, sites.map((site) => site.assignedPmId));
  return sites.map((site) => ({
    siteId: site.siteId,
    clientId: site.clientId,
    name: site.name,
    address: site.address,
    siteType: site.siteType,
    status: site.status,
    assignedPm: site.assignedPmId === null ? null : person(site.assignedPmId),
    accessNotes: site.accessNotes,
    latitude: site.coordinates?.latitude ?? null,
    longitude: site.coordinates?.longitude ?? null,
    archivedAt: site.archivedAt,
    createdAt: site.createdAt,
    updatedAt: site.updatedAt,
  }));
}

const viewOf = async (deps: OperationalDependencies, uow: UnitOfWork, site: SiteRecord) =>
  (await views(deps, uow, [site]))[0]!;

async function read(deps: OperationalDependencies, uow: UnitOfWork, scope: Scope, siteId: SiteId) {
  const site = await deps.sites.findSite(uow, scope, siteId);
  if (site === null) throw new NotFoundError();
  return site;
}

/** Steps 2 and 3 of §5: the lock, the row, then the right to change it. */
export async function lockedSite(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  actor: Actor,
  siteId: SiteId,
): Promise<SiteRecord> {
  if (!(await deps.sites.lockSite(uow, siteId, "no_key_update"))) throw new NotFoundError();
  return changeableSite(deps, uow, actor, siteId);
}

/** The row and the right to change it, for a caller that holds the site's lock. */
export async function changeableSite(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  actor: Actor,
  siteId: SiteId,
): Promise<SiteRecord> {
  const site = await read(deps, uow, actor.scope, siteId);
  if (!mayChangeSite(actor.scope, site)) throw new ForbiddenError();
  return site;
}

export async function createSite(
  deps: OperationalDependencies,
  context: ExecutionContext,
  input: unknown,
): Promise<{ readonly site: SiteView; readonly created: boolean }> {
  const actor = actorWith(context, MANAGERS);
  const fields = fieldsOf(createSiteBody, input);
  const named = (raw: string) => parseUserId("assignedPmId", raw);
  let assignedPmId: UserId | null;
  if (actor.role === "pm") {
    // A PM's site is their own; naming anyone else is refused before any row is read (UC3-04).
    if (fields.assignedPmId !== undefined) {
      if (fields.assignedPmId === null || named(fields.assignedPmId) !== actor.userId) throw new ForbiddenError();
    }
    assignedPmId = actor.userId;
  } else {
    assignedPmId = fields.assignedPmId == null ? null : named(fields.assignedPmId);
  }
  const site = {
    siteId: parseSiteId(fields.siteId),
    clientId: parseClientId(fields.clientId),
    name: new SiteName(fields.name),
    address: new Address(fields.address),
    siteType: parseSiteType(fields.siteType),
    assignedPmId,
    accessNotes: fields.accessNotes == null ? null : new AccessNotes(fields.accessNotes),
    coordinates: Coordinates.of(fields.latitude, fields.longitude),
    createdBy: actor.userId,
  };
  return command(deps, context, MANAGERS, async (uow) => {
    const held = await deps.clients.lockClient(uow, site.clientId, "share");
    const find = () => deps.sites.findSite(uow, actor.scope, site.siteId);
    /** §4.11: the same creator and client is a repeat, answered with the row as it now is. */
    const repeat = async (found: SiteRecord) => {
      if (found.createdBy !== actor.userId || found.clientId !== site.clientId) throw new RefusedError("ID_IN_USE");
      return { site: await viewOf(deps, uow, found), created: false };
    };
    const existing = await find();
    // An id used for something else is told first (§4.11); then a client that was not there to lock.
    const answer = existing === null ? null : await repeat(existing);
    if (!held) throw new NotFoundError();
    if (answer !== null) return answer;

    const client = await deps.clients.findClient(uow, actor.scope, site.clientId);
    if (client === null) throw new NotFoundError();
    if (!mayChangeClient(actor.scope, client)) throw new ForbiddenError();
    if (client.status !== "active") throw new RefusedError("NOT_ELIGIBLE");
    if (actor.role === "ceo" && assignedPmId !== null) await assertMayManage(deps.users, uow, assignedPmId);

    const inserted = await deps.sites.insertSite(uow, site);
    const row = await find();
    if (row === null) throw new Error("The site just written cannot be read");
    if (!inserted) return repeat(row);
    const about = { sourceObjectType: "Site", sourceObjectId: row.siteId };
    await uow.audit.append({
      ...about,
      entryType: AUDIT_TYPES.siteCreated,
      siteId: row.siteId,
      clientId: row.clientId,
      newValue: { status: row.status, siteType: row.siteType, assignedPmId: row.assignedPmId },
    });
    await uow.events.record({
      ...about,
      eventType: EVENT_TYPES.siteCreated,
      payload: { siteId: row.siteId, clientId: row.clientId },
    });
    return { site: await viewOf(deps, uow, row), created: true };
  });
}

const sameAddress = (a: AddressFields, b: AddressFields) =>
  a.street === b.street && a.city === b.city && a.postcode === b.postcode && a.country === b.country;

export async function updateSite(
  deps: OperationalDependencies,
  context: ExecutionContext,
  id: unknown,
  input: unknown,
): Promise<SiteView> {
  const actor = actorWith(context, MANAGERS);
  const siteId = parseSiteId(id);
  const fields = fieldsOf(updateSiteBody, input);
  const name = fields.name === undefined ? undefined : new SiteName(fields.name);
  const address = fields.address === undefined ? undefined : new Address(fields.address);
  const siteType = fields.siteType === undefined ? undefined : parseSiteType(fields.siteType);
  const accessNotes =
    fields.accessNotes === undefined
      ? undefined
      : fields.accessNotes === null
        ? null
        : new AccessNotes(fields.accessNotes);
  const coordinates =
    fields.latitude === undefined ? undefined : Coordinates.of(fields.latitude, fields.longitude);
  return command(deps, context, MANAGERS, async (uow) => {
    const site = await lockedSite(deps, uow, actor, siteId);
    // Only what differs is written, recorded and kept.
    const change: SiteChange = {
      ...(name !== undefined && name.value !== site.name ? { name } : {}),
      ...(address !== undefined && !sameAddress(address, site.address) ? { address } : {}),
      ...(siteType !== undefined && siteType !== site.siteType ? { siteType } : {}),
      ...(accessNotes !== undefined && (accessNotes?.value ?? null) !== site.accessNotes ? { accessNotes } : {}),
      ...(coordinates !== undefined &&
      (coordinates?.latitude !== site.coordinates?.latitude ||
        coordinates?.longitude !== site.coordinates?.longitude)
        ? { coordinates }
        : {}),
    };
    if (Object.keys(change).length === 0) return viewOf(deps, uow, site);
    // A position is two fields of the request, and recorded as those that differ.
    const changedFields = Object.keys(change).flatMap((field) =>
      field === "coordinates"
        ? (["latitude", "longitude"] as const).filter(
            (part) => change.coordinates?.[part] !== site.coordinates?.[part],
          )
        : [field],
    );
    if (site.status === "archived") throw new SiteArchivedError();
    if (change.address !== undefined) {
      await deps.previousAddresses.insertPreviousAddress(uow, {
        siteId,
        address: site.address,
        replacedBy: actor.userId,
      });
    }
    await deps.sites.updateSite(uow, actor.scope, siteId, change);
    const type = change.siteType;
    await uow.audit.append({
      entryType: AUDIT_TYPES.siteUpdated,
      sourceObjectType: "Site",
      sourceObjectId: siteId,
      siteId,
      clientId: site.clientId,
      ...(type === undefined ? {} : { previousValue: { siteType: site.siteType } }),
      newValue: { changedFields, ...(type === undefined ? {} : { siteType: type }) },
    });
    return viewOf(deps, uow, await read(deps, uow, actor.scope, siteId));
  });
}

export async function setSiteStatus(
  deps: OperationalDependencies,
  context: ExecutionContext,
  id: unknown,
  input: unknown,
): Promise<SiteView> {
  const actor = actorWith(context, MANAGERS);
  const siteId = parseSiteId(id);
  const status = parseSiteStatus(fieldsOf(statusBody, input).status);
  // Archiving has a route and conditions of its own (UC3-08).
  if (status === "archived") throw new InvalidValueError("status", "format", "Choose active or inactive.");
  return command(deps, context, MANAGERS, async (uow) => {
    const site = await lockedSite(deps, uow, actor, siteId);
    if (!planSiteStatus(site.status, status).changed) return viewOf(deps, uow, site);
    await deps.sites.updateSite(uow, actor.scope, siteId, { status });
    const about = { sourceObjectType: "Site", sourceObjectId: siteId };
    await uow.audit.append({
      ...about,
      entryType: AUDIT_TYPES.siteStatusChanged,
      siteId,
      clientId: site.clientId,
      previousValue: { status: site.status },
      newValue: { status },
    });
    await uow.events.record({
      ...about,
      eventType: EVENT_TYPES.siteStatusChanged,
      payload: { siteId, clientId: site.clientId, previousStatus: site.status, newStatus: status },
    });
    return viewOf(deps, uow, await read(deps, uow, actor.scope, siteId));
  });
}

export async function changeSitePm(
  deps: OperationalDependencies,
  context: ExecutionContext,
  id: unknown,
  input: unknown,
): Promise<SiteView> {
  const actor = actorWith(context, CEO_ONLY);
  const siteId = parseSiteId(id);
  const raw = fieldsOf(sitePmBody, input).assignedPmId;
  const assignedPmId = raw === null ? null : parseUserId("assignedPmId", raw);
  return command(deps, context, CEO_ONLY, async (uow) => {
    const site = await lockedSite(deps, uow, actor, siteId);
    if (site.assignedPmId === assignedPmId) return viewOf(deps, uow, site);
    if (site.status === "archived") throw new SiteArchivedError();
    if (assignedPmId !== null) await assertMayManage(deps.users, uow, assignedPmId);
    await deps.sites.updateSite(uow, actor.scope, siteId, { assignedPmId });
    await uow.audit.append({
      entryType: AUDIT_TYPES.sitePmReassigned,
      sourceObjectType: "Site",
      sourceObjectId: siteId,
      siteId,
      clientId: site.clientId,
      previousValue: { assignedPmId: site.assignedPmId },
      newValue: { assignedPmId },
    });
    return viewOf(deps, uow, await read(deps, uow, actor.scope, siteId));
  });
}

export async function getSite(
  deps: OperationalDependencies,
  context: ExecutionContext,
  id: unknown,
): Promise<SiteView & { readonly contacts: SiteContactView[] }> {
  const actor = actorWith(context, MANAGERS);
  const siteId = parseSiteId(id);
  return deps.run(context, async (uow) => {
    const site = await read(deps, uow, actor.scope, siteId);
    const contacts = await deps.contacts.listContacts(uow, actor.scope, siteId);
    return { ...(await viewOf(deps, uow, site)), contacts: contacts.map(contactView) };
  });
}

const siteCursor = z.strictObject({ siteId: z.string().uuid() });

/** §5.7: the named PMs who are not active, or are no longer a PM or CEO. */
async function unavailablePms(deps: OperationalDependencies, uow: UnitOfWork, scope: Scope): Promise<UserId[]> {
  const named = await deps.sites.listSitePmIds(uow, scope);
  const contexts = await userContexts(deps.users, uow, named);
  return named.filter((userId) => {
    const user = contexts.get(userId);
    return user === undefined || user.status !== "active" || (user.role !== "pm" && user.role !== "ceo");
  });
}

export async function listSites(
  deps: OperationalDependencies,
  context: ExecutionContext,
  query: Readonly<Record<string, unknown>>,
): Promise<Page<SiteView>> {
  const actor = actorWith(context, MANAGERS);
  const fields = fieldsOf(siteListQuery, query);
  if (fields.managerUnavailable !== undefined && actor.role !== "ceo") throw new ForbiddenError();
  const filter: SiteFilter = {
    clientId: fields.clientId === undefined ? undefined : parseClientId(fields.clientId),
    status: fields.status === undefined ? undefined : parseSiteStatus(fields.status),
    assignedPmId:
      fields.assignedPmId === undefined ? undefined : parseUserId("assignedPmId", fields.assignedPmId),
  };
  const { limit, cursor } = parsePageQuery(query);
  const after = cursor === undefined ? null : parseSiteId(decodeCursor(cursor, siteCursor).siteId);
  return deps.run(context, async (uow) => {
    const unavailablePmIds =
      fields.managerUnavailable === "true" ? await unavailablePms(deps, uow, actor.scope) : undefined;
    const rows = await deps.sites.listSites(uow, actor.scope, { ...filter, unavailablePmIds }, after, limit + 1);
    const page = buildPage(rows, limit, ({ siteId }) => ({ siteId }));
    return { data: await views(deps, uow, page.data), pagination: page.pagination };
  });
}

/** UC3-08: a site with no job left open (§4.2). An archived site answers as it is. */
export async function archiveSite(
  deps: OperationalDependencies,
  context: ExecutionContext,
  id: unknown,
): Promise<SiteView> {
  const actor = actorWith(context, CEO_ONLY);
  const siteId = parseSiteId(id);
  return command(deps, context, CEO_ONLY, async (uow) => {
    const site = await lockedSite(deps, uow, actor, siteId);
    if (site.status === "archived") return viewOf(deps, uow, site);
    // A new statement after the site's lock, which every job creation shares (§4.10).
    if (await deps.jobs.hasOpenJobAtSite(uow, actor.scope, siteId)) throw new RefusedError("SITE_HAS_OPEN_JOBS");
    await deps.sites.archiveSite(uow, actor.scope, siteId, actor.userId);
    const about = { sourceObjectType: "Site", sourceObjectId: siteId };
    await uow.audit.append({
      ...about,
      entryType: AUDIT_TYPES.siteArchived,
      siteId,
      clientId: site.clientId,
      previousValue: { status: site.status },
      newValue: { status: "archived" },
    });
    await uow.events.record({
      ...about,
      eventType: EVENT_TYPES.siteArchived,
      payload: { siteId, clientId: site.clientId },
    });
    return viewOf(deps, uow, await read(deps, uow, actor.scope, siteId));
  });
}
