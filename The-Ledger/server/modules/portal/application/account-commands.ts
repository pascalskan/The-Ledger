import { NotFoundError, type ExecutionContext, type UnitOfWork } from "../../../platform";
import { EmailAddress } from "../../identity";
import { siteChanges, type AccountRecord, type SiteScope } from "../domain/account";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";
import { contactName } from "../domain/contact-name";
import { RefusedError } from "../domain/errors";
import type { AccountDetail } from "./account-reads";
import { actorFor, idOf, runAs, type Dependencies } from "./context";
import { changeFields, fieldsOf, provisionFields, reactivateFields, scopeFields, scopeOf } from "./inputs";
import { countInvitation, requestLink, tryCountInvitation } from "./links";

// UC6a-01 to UC6a-05, the CEO's alone. One unit each: the CEO's row, Operational's reads, the
// account (locked), the other portal rows, the audit entry and the event. A repeat that changes
// nothing writes nothing.

type Entry = Omit<Parameters<UnitOfWork["audit"]["append"]>[0], "sourceObjectType" | "sourceObjectId" | "clientId">;

export function createAccountCommands(deps: Dependencies) {
  const audit = (uow: UnitOfWork, account: Pick<AccountRecord, "accountId" | "clientId">, entry: Entry) =>
    uow.audit.append({
      ...entry,
      sourceObjectType: "PortalAccount",
      sourceObjectId: account.accountId,
      clientId: account.clientId,
    });

  const event = (uow: UnitOfWork, type: string, account: Pick<AccountRecord, "accountId" | "clientId">) =>
    uow.events.record({
      eventType: type,
      sourceObjectType: "PortalAccount",
      sourceObjectId: account.accountId,
      payload: { accountId: account.accountId, clientId: account.clientId },
    });

  async function found(uow: UnitOfWork, accountId: string): Promise<AccountRecord> {
    const account = await deps.accounts.find(uow, accountId);
    if (account === null) throw new NotFoundError();
    return account;
  }

  async function locked(uow: UnitOfWork, accountId: string): Promise<AccountRecord> {
    const account = await deps.accounts.lock(uow, accountId);
    if (account === null) throw new NotFoundError();
    return account;
  }

  /** §4.2: while the client is inactive no link is asked for. */
  async function assertClientActive(uow: UnitOfWork, clientId: string): Promise<void> {
    const client = await deps.clients.read(uow, clientId);
    if (client === null) throw new NotFoundError();
    if (client.status !== "active") throw new RefusedError("CLIENT_INACTIVE");
  }

  async function assertSites(uow: UnitOfWork, clientId: string, scope: SiteScope): Promise<void> {
    if (scope.allSites || scope.siteIds.length === 0) return;
    if (!(await deps.clients.ownsSites(uow, clientId, scope.siteIds))) throw new NotFoundError();
  }

  function assertNotDeactivated(account: AccountRecord): void {
    if (account.status === "deactivated") throw new RefusedError("ACCOUNT_DEACTIVATED");
  }

  const detail = async (uow: UnitOfWork, accountId: string): Promise<AccountDetail> => ({
    ...(await found(uow, accountId)),
    siteIds: await deps.accounts.liveSites(uow, accountId),
  });

  /**
   * Every way in ends: sessions, links and the password, and the account is `invited` again. The
   * caller has locked the account and written any change of address first.
   */
  async function endAccess(
    uow: UnitOfWork,
    accountId: string,
    reason: "address_changed" | "password_reset" | "reactivated" | "deactivated",
  ): Promise<number> {
    // Before the links are read: one the worker is storing is then there to be superseded.
    await deps.links.hold(uow, accountId);
    const now = await deps.accounts.readNow(uow);
    const revokedSessions = await deps.sessions.revokeAll(uow, accountId, reason, now);
    await deps.links.supersedeAll(uow, accountId, now);
    await deps.credentials.clear(uow, accountId);
    return revokedSessions;
  }

  return {
    /** UC6a-01. */
    async provision(context: ExecutionContext, body: unknown): Promise<AccountDetail> {
      const actorId = actorFor(context, "manageAccounts");
      const input = fieldsOf(provisionFields, body);
      const email = new EmailAddress(input.email).value;
      const name = contactName(input.contactName);
      const scope = scopeOf(input);
      return runAs(deps, context, "manageAccounts", async (uow) => {
        await assertClientActive(uow, input.clientId);
        const made = await deps.accounts.insert(uow, {
          clientId: input.clientId,
          email,
          contactName: name,
          allSites: scope.allSites,
          createdBy: actorId,
        });
        if ("taken" in made) {
          throw new RefusedError(made.taken === "client" ? "CLIENT_HAS_ACCOUNT" : "ADDRESS_IN_USE");
        }
        const account = { accountId: made.accountId, clientId: input.clientId };
        await assertSites(uow, input.clientId, scope);
        await deps.credentials.insert(uow, made.accountId);
        const siteIds = scope.allSites ? [] : scope.siteIds;
        await deps.accounts.addSites(uow, made.accountId, siteIds, actorId);
        await countInvitation(deps, uow, email);
        await audit(uow, account, {
          entryType: AUDIT_CATALOGUE.provisioned.type,
          newValue: { status: "invited", allSites: scope.allSites, siteIds: [...siteIds] },
        });
        await event(uow, EVENT_CATALOGUE.provisioned.type, account);
        await requestLink(uow, made.accountId, "invitation");
        return detail(uow, made.accountId);
      });
    },

    /** UC6a-02. It never reactivates. */
    async change(context: ExecutionContext, accountId: unknown, body: unknown): Promise<AccountDetail> {
      actorFor(context, "manageAccounts");
      const id = idOf(accountId);
      const input = fieldsOf(changeFields, body);
      const email = input.email === undefined ? undefined : new EmailAddress(input.email).value;
      const name = input.contactName === undefined ? undefined : contactName(input.contactName);
      return runAs(deps, context, "manageAccounts", async (uow) => {
        // `client_id` never changes, so the client may be read before the account is locked.
        const seen = await found(uow, id);
        const client = email === undefined ? null : await deps.clients.read(uow, seen.clientId);
        const account = await locked(uow, id);
        assertNotDeactivated(account);
        const newEmail = email === undefined || email === account.email ? undefined : email;
        const newName = name === undefined || name === account.contactName ? undefined : name;
        if (newEmail === undefined && newName === undefined) return detail(uow, id);
        if (newEmail !== undefined && client?.status !== "active") throw new RefusedError("CLIENT_INACTIVE");
        const changed = await deps.accounts.update(uow, id, {
          ...(newName === undefined ? {} : { contactName: newName }),
          ...(newEmail === undefined ? {} : { email: newEmail, status: "invited" as const }),
        });
        if (!changed) throw new RefusedError("ADDRESS_IN_USE");
        const revokedSessions = newEmail === undefined ? 0 : await endAccess(uow, id, "address_changed");
        if (newEmail !== undefined) {
          const retryAfterSeconds = await tryCountInvitation(deps, uow, newEmail);
          // Thrown inside the unit: all of the change rolls back.
          if (retryAfterSeconds !== null) throw new RefusedError("ADDRESS_CHANGE_OVER_LIMIT", { retryAfterSeconds });
        }
        const changedFields = [...(newName === undefined ? [] : ["contactName"]), ...(newEmail === undefined ? [] : ["email"])];
        await audit(uow, account, {
          entryType: AUDIT_CATALOGUE.accountChanged.type,
          previousValue: { status: account.status },
          newValue: { status: newEmail === undefined ? account.status : "invited" },
          metadata: { changedFields, revokedSessions },
        });
        if (newEmail !== undefined) await requestLink(uow, id, "invitation");
        return detail(uow, id);
      });
    },

    /**
     * UC6a-03. A deactivated account's list may be changed too, so that it can be narrowed before
     * it is reactivated. Nothing is revoked: the scope is read on every request.
     */
    async setSites(context: ExecutionContext, accountId: unknown, body: unknown): Promise<AccountDetail> {
      const actorId = actorFor(context, "manageAccounts");
      const id = idOf(accountId);
      const scope = scopeOf(fieldsOf(scopeFields, body));
      return runAs(deps, context, "manageAccounts", async (uow) => {
        const seen = await found(uow, id);
        await assertSites(uow, seen.clientId, scope);
        const account = await locked(uow, id);
        const live = await deps.accounts.liveSites(uow, id);
        const { add, remove } = siteChanges(live, scope.allSites ? [] : scope.siteIds);
        if (account.allSites === scope.allSites && add.length === 0 && remove.length === 0) return detail(uow, id);
        await deps.accounts.removeSites(uow, id, remove, actorId);
        await deps.accounts.addSites(uow, id, add, actorId);
        await deps.accounts.update(uow, id, { allSites: scope.allSites });
        await audit(uow, account, {
          entryType: AUDIT_CATALOGUE.scopeChanged.type,
          previousValue: { allSites: account.allSites },
          newValue: { allSites: scope.allSites },
          metadata: { addedSiteIds: add, removedSiteIds: remove },
        });
        return detail(uow, id);
      });
    },

    /** UC6a-04. */
    async deactivate(context: ExecutionContext, accountId: unknown): Promise<AccountDetail> {
      const actorId = actorFor(context, "manageAccounts");
      const id = idOf(accountId);
      return runAs(deps, context, "manageAccounts", async (uow) => {
        const account = await locked(uow, id);
        if (account.status === "deactivated") return detail(uow, id);
        const at = await deps.accounts.readNow(uow);
        await deps.accounts.update(uow, id, { status: "deactivated", deactivation: { at, by: actorId } });
        const revokedSessions = await endAccess(uow, id, "deactivated");
        await audit(uow, account, {
          entryType: AUDIT_CATALOGUE.deactivated.type,
          previousValue: { status: account.status },
          newValue: { status: "deactivated" },
          metadata: { revokedSessions },
        });
        await event(uow, EVENT_CATALOGUE.deactivated.type, account);
        return detail(uow, id);
      });
    },

    /** UC6a-04: the address is asked for again, and nothing of the old access comes back. */
    async reactivate(context: ExecutionContext, accountId: unknown, body: unknown): Promise<AccountDetail> {
      actorFor(context, "manageAccounts");
      const id = idOf(accountId);
      const email = new EmailAddress(fieldsOf(reactivateFields, body).email).value;
      return runAs(deps, context, "manageAccounts", async (uow) => {
        const seen = await found(uow, id);
        const client = await deps.clients.read(uow, seen.clientId);
        const account = await locked(uow, id);
        if (account.status !== "deactivated") {
          // The same request again changes nothing; another address belongs to UC6a-02.
          if (email === account.email) return detail(uow, id);
          throw new RefusedError("STEP_NOT_ALLOWED");
        }
        if (client?.status !== "active") throw new RefusedError("CLIENT_INACTIVE");
        const changed = await deps.accounts.update(uow, id, { email, status: "invited", deactivation: null });
        if (!changed) throw new RefusedError("ADDRESS_IN_USE");
        const revokedSessions = await endAccess(uow, id, "reactivated");
        await countInvitation(deps, uow, email);
        await audit(uow, account, {
          entryType: AUDIT_CATALOGUE.reactivated.type,
          previousValue: { status: "deactivated" },
          newValue: { status: "invited" },
          metadata: { changedFields: email === account.email ? [] : ["email"], revokedSessions },
        });
        await requestLink(uow, id, "invitation");
        return detail(uow, id);
      });
    },

    /** UC6a-05: an invitation again, for an account still waiting for one. */
    async sendLink(context: ExecutionContext, accountId: unknown): Promise<void> {
      actorFor(context, "manageAccounts");
      const id = idOf(accountId);
      await runAs(deps, context, "manageAccounts", async (uow) => {
        const seen = await found(uow, id);
        const client = await deps.clients.read(uow, seen.clientId);
        const account = await locked(uow, id);
        assertNotDeactivated(account);
        // An account with a password is given a new one by `resetPassword`.
        if (account.status !== "invited") throw new RefusedError("STEP_NOT_ALLOWED");
        if (client?.status !== "active") throw new RefusedError("CLIENT_INACTIVE");
        await countInvitation(deps, uow, account.email);
        await audit(uow, account, { entryType: AUDIT_CATALOGUE.linkRequested.type });
        await requestLink(uow, id, "invitation");
      });
    },

    /**
     * UC6a-05: the password is cleared, every way in ends and a new link is sent. Over the link
     * limit the access still ends, and is committed, before the refusal: only the link is left out.
     */
    async resetPassword(context: ExecutionContext, accountId: unknown): Promise<void> {
      actorFor(context, "manageAccounts");
      const id = idOf(accountId);
      const retryAfterSeconds = await runAs(deps, context, "manageAccounts", async (uow) => {
        const seen = await found(uow, id);
        const client = await deps.clients.read(uow, seen.clientId);
        const account = await locked(uow, id);
        assertNotDeactivated(account);
        if (client?.status !== "active") throw new RefusedError("CLIENT_INACTIVE");
        await deps.accounts.update(uow, id, { status: "invited" });
        const revokedSessions = await endAccess(uow, id, "password_reset");
        const wait = await tryCountInvitation(deps, uow, account.email);
        await audit(uow, account, {
          entryType: AUDIT_CATALOGUE.linkRequested.type,
          previousValue: { status: account.status },
          newValue: { status: "invited" },
          metadata: { passwordCleared: true, revokedSessions, linkRequested: wait === null },
        });
        if (wait === null) await requestLink(uow, id, "invitation");
        return wait;
      });
      if (retryAfterSeconds !== null) throw new RefusedError("PASSWORD_CLEARED_NO_LINK", { retryAfterSeconds });
    },

    /** UC6a-05. Allowed whatever the client's status: it only takes access away. */
    async endSessions(context: ExecutionContext, accountId: unknown): Promise<void> {
      actorFor(context, "manageAccounts");
      const id = idOf(accountId);
      await runAs(deps, context, "manageAccounts", async (uow) => {
        const account = await locked(uow, id);
        assertNotDeactivated(account);
        const count = await deps.sessions.revokeAll(uow, id, "sessions_ended", await deps.accounts.readNow(uow));
        if (count === 0) return;
        await audit(uow, account, { entryType: AUDIT_CATALOGUE.sessionsEnded.type, metadata: { count } });
      });
    },
  };
}

export type AccountCommands = ReturnType<typeof createAccountCommands>;
