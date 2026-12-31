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
  stampLogin(uow: Uow, accountId: string, when: Date): Promise<void>;
}

export interface AddressRepository<Tx> {
  /**
   * Whose the address is, among accounts that are not deactivated, across all companies: this is how
   * the company is found before there is one.
   */
  find(tx: Tx, email: string): Promise<{ companyId: string; accountId: string } | null>;
}

export interface CredentialRepository<Uow> {
  /** Makes the row with no usable password. */
  insert(uow: Uow, accountId: string): Promise<void>;
  clear(uow: Uow, accountId: string): Promise<void>;
  /** The stored hash, or null when no password works. */
  read(uow: Uow, accountId: string): Promise<string | null>;
  save(uow: Uow, accountId: string, passwordHash: string): Promise<void>;
}

export interface SessionRepository<Uow> {
  /** Ends every live session of the account, locked in `session_id` order. The number ended. */
  revokeAll(uow: Uow, accountId: string, reason: RevocationReason, now: Date): Promise<number>;
  /** Ends the company's live sessions made before this lifecycle version. */
  revokeStale(uow: Uow, lifecycleVersion: number, reason: RevocationReason, now: Date): Promise<number>;
  /** The new session's id. */
  insert(
    uow: Uow,
    session: { accountId: string; absoluteExpiresAt: Date; lifecycleVersion: number; clientSwitchOffs: number },
  ): Promise<string>;
  insertRefreshToken(uow: Uow, sessionId: string, tokenHash: Buffer, expiresAt: Date): Promise<void>;
  findRefreshToken(uow: Uow, tokenHash: Buffer): Promise<RefreshTokenRecord | null>;
  lock(uow: Uow, sessionId: string): Promise<void>;
  /** False when another rotation got there first. */
  rotate(uow: Uow, tokenId: string, now: Date): Promise<boolean>;
  /** False when the session was revoked already. */
  revoke(uow: Uow, sessionId: string, reason: RevocationReason, now: Date): Promise<boolean>;
  /** The account's live sessions, each with when its unrotated token was issued. */
  listLive(uow: Uow, accountId: string, now: Date): Promise<{ sessionId: string; tokenIssuedAt: Date }[]>;
  /** One statement: the account, and the named session if it is this account's. No lock. */
  readAuthority(uow: Uow, accountId: string, sessionId: string): Promise<AuthorityRecord | null>;
}

export interface RefreshTokenRecord {
  readonly tokenId: string;
  readonly sessionId: string;
  readonly accountId: string;
  readonly expiresAt: Date;
  readonly rotatedAt: Date | null;
  readonly sessionRevokedAt: Date | null;
  readonly sessionExpiresAt: Date;
  readonly lifecycleVersion: number;
  readonly clientSwitchOffs: number;
}

export interface AuthorityRecord {
  readonly clientId: string;
  readonly status: AccountStatus;
  readonly session: {
    /** Neither revoked nor expired, by the database's clock. */
    readonly open: boolean;
    readonly lifecycleVersion: number;
    readonly clientSwitchOffs: number;
  } | null;
}

export interface LinkRepository<Uow> {
  /** Until the unit ends, nobody else holds this account's links. Takes no row. */
  hold(uow: Uow, accountId: string): Promise<void>;
  /** Ends every live link of the account. */
  supersedeAll(uow: Uow, accountId: string, now: Date): Promise<void>;
  insert(
    uow: Uow,
    link: { accountId: string; purpose: LinkPurpose; tokenHash: Buffer; addressHash: Buffer; lifetimeMs: number },
  ): Promise<void>;
  find(uow: Uow, tokenHash: Buffer): Promise<PasswordLinkRecord | null>;
  /** False when the link was used or superseded meanwhile. */
  markUsed(uow: Uow, tokenId: string, now: Date): Promise<boolean>;
}

export interface PasswordLinkRecord {
  readonly tokenId: string;
  readonly accountId: string;
  readonly purpose: LinkPurpose;
  readonly addressHash: Buffer;
  readonly expiresAt: Date;
  readonly usedAt: Date | null;
  readonly supersededAt: Date | null;
}

export interface LinkCounterState {
  readonly count: number;
  readonly windowStartedAt: Date;
  readonly blockedUntil: Date | null;
}

/** Counters of an address, known or not. No company, so they take the transaction of any unit. */
export interface LinkCounterRepository<Tx> {
  /** Makes the row if there is none, and locks it. */
  lock(tx: Tx, addressHash: Buffer, purpose: LinkPurpose): Promise<LinkCounterState>;
  save(tx: Tx, addressHash: Buffer, purpose: LinkPurpose, counter: LinkCounterState): Promise<void>;
  readNow(tx: Tx): Promise<Date>;
}

export interface AttemptLimits {
  readonly limit: number;
  readonly windowMs: number;
  readonly blockMs: number;
}

export type Counted =
  | { readonly allowed: false }
  | { readonly allowed: true; readonly newlyBlocked: boolean; readonly window: string };

/** The sign-in count of an address (§4.7). */
export interface SignInCounterRepository<Tx> {
  /** Counts one attempt, unless a block is running. */
  count(tx: Tx, addressHash: Buffer, limits: AttemptLimits): Promise<Counted>;
  /** A success takes one back, in the window it was counted in. */
  takeBack(tx: Tx, addressHash: Buffer, window: string, limits: AttemptLimits): Promise<void>;
  /** A new password ends the block. */
  clear(tx: Tx, addressHash: Buffer, now: Date): Promise<void>;
}

export interface JobSummaryRecord {
  readonly jobId: string;
  readonly summary: string;
  readonly updatedAt: Date;
}

export interface JobSummaryRepository<Uow> {
  find(uow: Uow, jobIds: readonly string[]): Promise<JobSummaryRecord[]>;
  /** False when the job already had this text. */
  write(uow: Uow, jobId: string, summary: string, writtenBy: string): Promise<boolean>;
}

export interface CrewNameRecord {
  readonly userId: string;
  readonly firstName: string;
  readonly roleLabel: string;
  readonly updatedAt: Date;
}

export interface CrewNameRepository<Uow> {
  find(uow: Uow, userIds: readonly string[]): Promise<CrewNameRecord[]>;
  /** By `userId`, after the one given; only those named in `userIds`, when given. */
  list(uow: Uow, after: string | null, limit: number, userIds: readonly string[] | null): Promise<CrewNameRecord[]>;
  /** The names of the fields that changed. */
  write(
    uow: Uow,
    entry: { userId: string; firstName: string; roleLabel: string },
    setBy: string,
  ): Promise<("firstName" | "roleLabel")[]>;
}
