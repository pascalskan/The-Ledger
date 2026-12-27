import {
  buildPage,
  decodeCursor,
  NotFoundError,
  parsePageQuery,
  type ExecutionContext,
  type Page,
  type UnitOfWork,
} from "../../../platform";
import { z } from "zod";
import type { Scope } from "../domain/access-policy";
import { parseClientId, parseSiteId, type ClientId, type SiteId } from "../domain/ids";
import type { AddressPosition } from "../domain/repositories";
import type { AddressFields } from "../domain/site";
import { actorWith, MANAGERS, type OperationalDependencies } from "./context";
import { fieldsOf, pageQuery } from "./inputs";
import { personRefs, type PersonRef } from "./people";

// Q3-19, 20: the old addresses of a client or a site, newest first (§3.3).

export type PreviousAddressView = { readonly replacedAt: Date; readonly replacedBy: PersonRef } & (
  | { readonly billingAddress: string }
  | { readonly address: AddressFields }
);

// The database's own text of the time, to the microsecond: a JavaScript Date would lose it.
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/;
/**
 * A real time, so that the cast in the query cannot fail: 30 February would, and so would year 0000,
 * which JavaScript takes and PostgreSQL does not. Every other year of four digits is within its range.
 */
const isTime = (text: string) => {
  const at = Date.parse(text);
  return TIME.test(text) && !text.startsWith("0000") && !Number.isNaN(at) && new Date(at).toISOString().slice(0, 19) === text.slice(0, 19);
};
const addressCursor = z.strictObject({ replacedAt: z.string().refine(isTime), addressId: z.string().uuid() });

async function history(
  deps: OperationalDependencies,
  context: ExecutionContext,
  of: { readonly clientId: ClientId } | { readonly siteId: SiteId },
  query: Readonly<Record<string, unknown>>,
  scope: Scope,
  parentIsThere: (uow: UnitOfWork) => Promise<boolean>,
): Promise<Page<PreviousAddressView>> {
  fieldsOf(pageQuery, query);
  const { limit, cursor } = parsePageQuery(query);
  const after: AddressPosition | null = cursor === undefined ? null : decodeCursor(cursor, addressCursor);
  return deps.run(context, async (uow) => {
    if (!(await parentIsThere(uow))) throw new NotFoundError();
    const rows = await deps.previousAddresses.listPreviousAddresses(uow, scope, of, after, limit + 1);
    const page = buildPage(rows, limit, (row) => ({ replacedAt: row.position, addressId: row.addressId }));
    const person = await personRefs(deps.users, uow, page.data.map((row) => row.replacedBy));
    const data = page.data.map((row): PreviousAddressView => {
      const who = { replacedAt: row.replacedAt, replacedBy: person(row.replacedBy) };
      return "billingAddress" in row
        ? { ...who, billingAddress: row.billingAddress }
        : { ...who, address: row.address };
    });
    return { data, pagination: page.pagination };
  });
}

export async function listClientAddresses(
  deps: OperationalDependencies,
  context: ExecutionContext,
  id: unknown,
  query: Readonly<Record<string, unknown>>,
): Promise<Page<PreviousAddressView>> {
  const { scope } = actorWith(context, MANAGERS);
  const clientId = parseClientId(id);
  return history(deps, context, { clientId }, query, scope, async (uow) =>
    (await deps.clients.findClient(uow, scope, clientId)) !== null,
  );
}

export async function listSiteAddresses(
  deps: OperationalDependencies,
  context: ExecutionContext,
  id: unknown,
  query: Readonly<Record<string, unknown>>,
): Promise<Page<PreviousAddressView>> {
  const { scope } = actorWith(context, MANAGERS);
  const siteId = parseSiteId(id);
  return history(deps, context, { siteId }, query, scope, async (uow) =>
    (await deps.sites.findSite(uow, scope, siteId)) !== null,
  );
}
