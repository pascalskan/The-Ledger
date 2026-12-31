import type { AccountRecord, AccountStatus, LinkPurpose, RevocationReason } from "./account";

// What the use cases ask of the store. `Uow` is the platform's unit of work, named by the
// implementation: domain/ imports nothing of the platform. Every method answers for the company of
// the unit's context only.

export interface AccountPosition {
  /** The database's own text of `created_at`, microseconds kept. */
  readonly position: string;
  readonly accountId: string;
}

export interface NewAccount {
  readonly clientId: string;
  readonly email: string;
  readonly contactName: string;
  readonly allSites: boolean;
  readonly createdBy: string;
}

export interface AccountChanges {
  readonly email?: string;
  readonly contactName?: string;
  readonly allSites?: boolean;
  readonly status?: AccountStatus;
  /** Set on deactivation, null on reactivation. */
  readonly deactivation?: { readonly at: Date; readonly by: string } | null;
}

/** Which unique rule an address or client ran into. */
export type Taken = "client" | "address";

export interface AccountRepository<Uow> {
  find(uow: Uow, accountId: string): Promise<AccountRecord | null>;
  findByClient(uow: Uow, clientId: string): Promise<AccountRecord | null>;
  /** `FOR NO KEY UPDATE`: every command on an account takes this first of the portal's rows. */
  lock(uow: Uow, accountId: string): Promise<AccountRecord | null>;
  list(uow: Uow, after: AccountPosition | null, limit: number): Promise<(AccountRecord & { position: string })[]>;
  /** The new id, or what is taken: nothing is written and the unit goes on. */
  insert(uow: Uow, account: NewAccount): Promise<{ accountId: string } | { taken: Taken }>;
  /** `updated_at` is set. False, with the transaction over, for an address another account holds. */
  update(uow: Uow, accountId: string, changes: AccountChanges): Promise<boolean>;
  liveSites(uow: Uow, accountId: string): Promise<string[]>;
  addSites(uow: Uow, accountId: string, siteIds: readonly string[], addedBy: string): Promise<void>;
  removeSites(uow: Uow, accountId: string, siteIds: readonly string[], removedBy: string): Promise<void>;
  readNow(uow: Uow): Promise<Date>;
}

export interface CredentialRepository<Uow> {
  /** Makes the row with no usable password. */
  insert(uow: Uow, accountId: string): Promise<void>;
  clear(uow: Uow, accountId: string): Promise<void>;
}

export interface SessionRepository<Uow> {
  /** Ends every live session of the account, locked in `session_id` order. The number ended. */
  revokeAll(uow: Uow, accountId: string, reason: RevocationReason, now: Date): Promise<number>;
  /** Ends the company's live sessions made before this lifecycle version. */
  revokeStale(uow: Uow, lifecycleVersion: number, reason: RevocationReason, now: Date): Promise<number>;
}

export interface LinkRepository<Uow> {
  /** Ends every live link of the account. */
  supersedeAll(uow: Uow, accountId: string, now: Date): Promise<void>;
  insert(
    uow: Uow,
    link: { accountId: string; purpose: LinkPurpose; tokenHash: Buffer; addressHash: Buffer; lifetimeMs: number },
  ): Promise<void>;
}

export interface LinkCounterState {
  readonly count: number;
  readonly windowStartedAt: Date;
  readonly blockedUntil: Date | null;
}

export interface LinkCounterRepository<Uow> {
  /** Makes the row if there is none, and locks it. */
  lock(uow: Uow, addressHash: Buffer, purpose: LinkPurpose): Promise<LinkCounterState>;
  save(uow: Uow, addressHash: Buffer, purpose: LinkPurpose, counter: LinkCounterState): Promise<void>;
}
