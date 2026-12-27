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
import { mayChangeClient, type Scope } from "../domain/access-policy";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import {
  BillingAddress,
  ClientName,
  parseClientStatus,
  PaymentTermsDays,
  planClientStatus,
  type ClientStatus,
} from "../domain/client";
import { EmailAddress, PhoneNumber } from "../domain/contact-details";
import { RefusedError } from "../domain/errors";
import { parseClientId, type ClientId } from "../domain/ids";
import type { ClientRecord } from "../domain/records";
import type { ClientChange } from "../domain/repositories";
import { actorWith, command, MANAGERS, type Actor, type OperationalDependencies } from "./context";
import { clientListQuery, createClientBody, fieldsOf, statusBody, updateClientBody } from "./inputs";

// UC3-01 to 03 and Q3-01, 02: the company's clients. CEO and PM; a PM changes their own (§4.3).

export interface ClientView {
  readonly clientId: string;
  readonly name: string;
  readonly status: ClientStatus;
  readonly email: string | null;
  readonly phone: string | null;
  readonly billingAddress: string | null;
  readonly paymentTermsDays: number | null;
  readonly mayChange: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

const view = (scope: Scope, client: ClientRecord): ClientView => ({
  clientId: client.clientId,
  name: client.name,
  status: client.status,
  email: client.email,
  phone: client.phone,
  billingAddress: client.billingAddress,
  paymentTermsDays: client.paymentTermsDays,
  mayChange: mayChangeClient(scope, client),
  createdAt: client.createdAt,
  updatedAt: client.updatedAt,
});

/** Null and left out both mean none. */
const given = <T>(raw: unknown, make: (value: unknown) => T): T | null =>
  raw === null || raw === undefined ? null : make(raw);

/** A field of a change: undefined is kept, null clears. */
const changed = <T>(raw: unknown, make: (value: unknown) => T): T | null | undefined =>
  raw === undefined ? undefined : given(raw, make);

export async function createClient(
  deps: OperationalDependencies,
  context: ExecutionContext,
  input: unknown,
): Promise<{ readonly client: ClientView; readonly created: boolean }> {
  const actor = actorWith(context, MANAGERS);
  const fields = fieldsOf(createClientBody, input);
  const client = {
    clientId: parseClientId(fields.clientId),
    name: new ClientName(fields.name),
    email: given(fields.email, (value) => new EmailAddress(value)),
    phone: given(fields.phone, (value) => new PhoneNumber(value)),
    billingAddress: given(fields.billingAddress, (value) => new BillingAddress(value)),
    paymentTermsDays: given(fields.paymentTermsDays, (value) => new PaymentTermsDays(value)),
    createdBy: actor.userId,
  };
  return command(deps, context, MANAGERS, async (uow) => {
    const find = () => deps.clients.findClient(uow, actor.scope, client.clientId);
    /** §4.11: the same creator is a repeat, answered with the row as it now is. */
    const repeat = (found: ClientRecord) => {
      if (found.createdBy !== actor.userId) throw new RefusedError("ID_IN_USE");
      return { client: view(actor.scope, found), created: false };
    };
    const existing = await find();
    if (existing !== null) return repeat(existing);
    const inserted = await deps.clients.insertClient(uow, client);
    const row = await find();
    if (row === null) throw new Error("The client just written cannot be read");
    if (!inserted) return repeat(row);
    await uow.audit.append({
      entryType: AUDIT_TYPES.clientCreated,
      sourceObjectType: "Client",
      sourceObjectId: client.clientId,
      clientId: client.clientId,
      newValue: { status: row.status, paymentTermsDays: row.paymentTermsDays },
    });
    await uow.events.record({
      eventType: EVENT_TYPES.clientCreated,
      sourceObjectType: "Client",
      sourceObjectId: client.clientId,
      payload: { clientId: client.clientId },
    });
    return { client: view(actor.scope, row), created: true };
  });
}

/** Steps 2 and 3 of §5: the lock, the row, then the right to change it. */
async function lockedClient(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  actor: Actor,
  clientId: ClientId,
): Promise<ClientRecord> {
  if (!(await deps.clients.lockClient(uow, clientId, "no_key_update"))) throw new NotFoundError();
  const client = await deps.clients.findClient(uow, actor.scope, clientId);
  if (client === null) throw new NotFoundError();
  if (!mayChangeClient(actor.scope, client)) throw new ForbiddenError();
  return client;
}

async function written(deps: OperationalDependencies, uow: UnitOfWork, actor: Actor, clientId: ClientId) {
  const client = await deps.clients.findClient(uow, actor.scope, clientId);
  if (client === null) throw new Error("The client just written cannot be read");
  return view(actor.scope, client);
}

export async function updateClient(
  deps: OperationalDependencies,
  context: ExecutionContext,
  id: unknown,
  input: unknown,
): Promise<ClientView> {
  const actor = actorWith(context, MANAGERS);
  const clientId = parseClientId(id);
  const fields = fieldsOf(updateClientBody, input);
  const asked = {
    name: fields.name === undefined ? undefined : new ClientName(fields.name),
    email: changed(fields.email, (value) => new EmailAddress(value)),
    phone: changed(fields.phone, (value) => new PhoneNumber(value)),
    billingAddress: changed(fields.billingAddress, (value) => new BillingAddress(value)),
    paymentTermsDays: changed(fields.paymentTermsDays, (value) => new PaymentTermsDays(value)),
  } satisfies ClientChange;
  return command(deps, context, MANAGERS, async (uow) => {
    const client = await lockedClient(deps, uow, actor, clientId);
    // Only what differs is written, recorded and kept.
    const names = (Object.keys(asked) as (keyof typeof asked)[]).filter(
      (name) => asked[name] !== undefined && (asked[name]?.value ?? null) !== client[name],
    );
    if (names.length === 0) return view(actor.scope, client);
    const change: ClientChange = Object.fromEntries(names.map((name) => [name, asked[name]]));
    if (names.includes("billingAddress") && client.billingAddress !== null) {
      await deps.previousAddresses.insertPreviousAddress(uow, {
        clientId,
        billingAddress: client.billingAddress,
        replacedBy: actor.userId,
      });
    }
    await deps.clients.updateClient(uow, actor.scope, clientId, change);
    const terms = names.includes("paymentTermsDays");
    await uow.audit.append({
      entryType: AUDIT_TYPES.clientUpdated,
      sourceObjectType: "Client",
      sourceObjectId: clientId,
      clientId,
      ...(terms ? { previousValue: { paymentTermsDays: client.paymentTermsDays } } : {}),
      newValue: {
        changedFields: names,
        ...(terms ? { paymentTermsDays: change.paymentTermsDays?.value ?? null } : {}),
      },
    });
    return written(deps, uow, actor, clientId);
  });
}

export async function setClientStatus(
  deps: OperationalDependencies,
  context: ExecutionContext,
  id: unknown,
  input: unknown,
): Promise<ClientView> {
  const actor = actorWith(context, MANAGERS);
  const clientId = parseClientId(id);
  const status = parseClientStatus(fieldsOf(statusBody, input).status);
  return command(deps, context, MANAGERS, async (uow) => {
    const client = await lockedClient(deps, uow, actor, clientId);
    if (!planClientStatus(client.status, status).changed) return view(actor.scope, client);
    await deps.clients.updateClient(uow, actor.scope, clientId, { status });
    await uow.audit.append({
      entryType: AUDIT_TYPES.clientStatusChanged,
      sourceObjectType: "Client",
      sourceObjectId: clientId,
      clientId,
      previousValue: { status: client.status },
      newValue: { status },
    });
    return written(deps, uow, actor, clientId);
  });
}

export async function getClient(
  deps: OperationalDependencies,
  context: ExecutionContext,
  id: unknown,
): Promise<ClientView> {
  const actor = actorWith(context, MANAGERS);
  const clientId = parseClientId(id);
  return deps.run(context, async (uow) => {
    const client = await deps.clients.findClient(uow, actor.scope, clientId);
    if (client === null) throw new NotFoundError();
    return view(actor.scope, client);
  });
}

const clientCursor = z.strictObject({ clientId: z.string().uuid() });

export async function listClients(
  deps: OperationalDependencies,
  context: ExecutionContext,
  query: Readonly<Record<string, unknown>>,
): Promise<Page<ClientView>> {
  const actor = actorWith(context, MANAGERS);
  const { status } = fieldsOf(clientListQuery, query);
  const { limit, cursor } = parsePageQuery(query);
  const after = cursor === undefined ? null : parseClientId(decodeCursor(cursor, clientCursor).clientId);
  const filter = { status: status === undefined ? undefined : parseClientStatus(status) };
  return deps.run(context, async (uow) => {
    const rows = await deps.clients.listClients(uow, actor.scope, filter, after, limit + 1);
    return buildPage(
      rows.map((row) => view(actor.scope, row)),
      limit,
      ({ clientId }) => ({ clientId }),
    );
  });
}
