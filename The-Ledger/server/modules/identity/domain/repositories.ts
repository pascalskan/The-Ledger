import type { DisplayName } from "./display-name";
import type { EmailAddress } from "./email-address";
import type { LinkCounter } from "./link-limits";
import type { LinkPurpose } from "./password-link";
import type {
  ActiveUser,
  AddressChange,
  Authority,
  AuthenticatorRecord,
  CeoAccount,
  ChallengeRecord,
  EmailCodeRecord,
  KeyUse,
  LinkRecipient,
  LinkTokenRecord,
  ListedUser,
  LiveSession,
  LockedUser,
  NamedUser,
  NewChallenge,
  NewSession,
  RefreshRecord,
  SealedValue,
  SessionRecord,
  SignInFacts,
  UserContextRecord,
  UserPosition,
  UserRecord,
} from "./records";
import type { Sensitive } from "./sensitive";
import type { RevocationReason } from "./session";
import type { DoctrineRole } from "./user";

// The identity module's data access. `Unit` is the caller's unit of work and `Tx` its
// transaction (domain code cannot name the platform's types). No method takes a company: it is the
// one in the unit's context.
//
// Lock order (§5.4). A unit takes its row locks in this order and never goes back:
//   0. the tenant's rows            the platform's and the tenant module's, not these
//   1. the company guard            `lockGuard`
//   2. every user row it needs      `lockUsers`, one call, before anything is decided from them
//   3. one authenticator            `lockAuthenticator`
//   4. sessions, by id              `lockSession`, `revoke…`
//   5. tokens, challenges, recovery codes (by id), the address, the attempt counters
//      (sign_in, reset, invitation, two_factor), the credential row
// A method that writes several rows of one table locks them in id order. A unit that only counts a
// `reentry` attempt locks the credential row and nothing else.
//
// A time read into JavaScript has lost its microseconds: never compare one with a column for
// equality in SQL. Copy or compare inside SQL, or compare two such readings in JavaScript.
//
// `now` is the caller's one reading of the database clock (`readNow`), taken after its locks.

export interface UserRepository<Unit, Tx> {
  readNow(unit: Unit): Promise<Date>;
  /** Makes the guard row if the company has none, and locks it. */
  lockGuard(unit: Unit): Promise<void>;
  /** One statement, in `user_id` order. An id that is no user of the company is left out. */
  lockUsers(unit: Unit, userIds: readonly string[]): Promise<LockedUser[]>;

  findUser(unit: Unit, userId: string): Promise<UserRecord | null>;
  /** By `(created_at, user_id)`, after the given one. */
  listUsers(unit: Unit, after: UserPosition | null, limit: number): Promise<ListedUser[]>;
  readSignInFacts(unit: Unit, userId: string): Promise<SignInFacts | null>;
  /** Reads only what ledger_worker may read. */
  readRecipient(unit: Unit, userId: string): Promise<LinkRecipient | null>;
  readContexts(unit: Unit, userIds: readonly string[]): Promise<UserContextRecord[]>;
  readNames(unit: Unit, userIds: readonly string[]): Promise<NamedUser[]>;
  /**
   * When the `nth` newest of the accounts a person created after `since` was made, or null if
   * there are fewer. The operator's script names no creator, so its accounts are not among them.
   */
  readNthNewestCreation(unit: Unit, since: Date, nth: number): Promise<Date | null>;
  listActiveUsers(
    unit: Unit,
    roles: readonly DoctrineRole[],
    afterUserId: string | null,
    limit: number,
  ): Promise<ActiveUser[]>;
  listCeos(unit: Unit): Promise<CeoAccount[]>;
  countOtherActiveCeos(unit: Unit, exceptUserId: string): Promise<number>;

  insertUser(unit: Unit, user: { readonly displayName: DisplayName; readonly createdBy: string | null }): Promise<string>;
  insertRole(unit: Unit, userId: string, role: DoctrineRole): Promise<void>;
  saveRole(unit: Unit, userId: string, role: DoctrineRole): Promise<void>;
  /** `activated_at` is set only if it never was. */
  activateUser(unit: Unit, userId: string, now: Date): Promise<void>;
  deactivateUser(unit: Unit, userId: string, now: Date): Promise<void>;
  reactivateUser(unit: Unit, userId: string): Promise<void>;

  /** The one read across companies (§3.3). */
  findAccountByEmail(tx: Tx, email: EmailAddress): Promise<{ companyId: string; userId: string } | null>;
  /** Who of this company holds the address, to answer a refused one. */
  findAddressHolder(unit: Unit, email: EmailAddress): Promise<{ userId: string; archived: boolean } | null>;
  /** False, with nothing written, if the address is held: no unique violation is raised (§5.2). */
  insertAddress(unit: Unit, userId: string, email: EmailAddress): Promise<boolean>;
  changeAddress(unit: Unit, userId: string, email: EmailAddress): Promise<void>;
  releaseAddress(unit: Unit, userId: string, now: Date): Promise<void>;
  insertAddressChange(
    unit: Unit,
    change: {
      readonly userId: string;
      readonly previousEmail: string;
      readonly newEmail: EmailAddress;
      readonly changedBy: string | null;
    },
  ): Promise<void>;
  /** Newest first, at most 50. */
  listAddressChanges(unit: Unit, userId: string): Promise<AddressChange[]>;
}

export type Counted =
  /** `window` is handed back to take the count back. `newlyBlocked`: this attempt set the block. */
  | { readonly allowed: true; readonly window: string; readonly newlyBlocked: boolean }
  | { readonly allowed: false; readonly blockedUntil: Date };

export interface CredentialRepository<Unit> {
  savePassword(unit: Unit, userId: string, passwordHash: Sensitive, now: Date): Promise<void>;
  clearPassword(unit: Unit, userId: string): Promise<void>;
  /** Locks the credential row. Null if the user never set a password. */
  lockCredential(unit: Unit, userId: string): Promise<EmailCodeRecord | null>;

  /** Locks the credential row, then counts in one statement, unless blocked. The row must exist. */
  countReentry(unit: Unit, userId: string): Promise<Counted>;
  takeBackReentry(unit: Unit, userId: string, window: string): Promise<void>;
  clearReentry(unit: Unit, userId: string, now: Date): Promise<void>;

  /** Records the transaction's `now()`, which is the challenge's `created_at`. */
  recordEmailSend(unit: Unit, userId: string, now: Date): Promise<void>;
  /** Removes the challenge's send and notes the refund. The caller has judged that it may. */
  refundEmailSend(unit: Unit, userId: string, challengeId: string, now: Date): Promise<void>;
  addEmailFailure(unit: Unit, userId: string, now: Date): Promise<void>;
  clearEmailRecords(unit: Unit, userId: string): Promise<void>;
}

export interface TwoFactorRepository<Unit> {
  lockAuthenticator(unit: Unit, userId: string): Promise<AuthenticatorRecord | null>;
  savePendingSecret(unit: Unit, userId: string, secret: SealedValue, fromRecovery: boolean, now: Date): Promise<void>;
  /**
   * The pending secret becomes the confirmed one; `step` is the one it was confirmed with.
   * `holdUntil` only ever extends a hold (§4.13): null and an earlier time leave it.
   */
  confirmSecret(
    unit: Unit,
    userId: string,
    confirmed: { readonly step: number; readonly holdUntil: Date | null; readonly now: Date },
  ): Promise<void>;
  /** False if this step or a later one was already used: a code is accepted once. */
  acceptStep(unit: Unit, userId: string, step: number): Promise<boolean>;
  /** The same secret under the current key. */
  resealSecret(unit: Unit, userId: string, secret: SealedValue, now: Date): Promise<void>;
  addCodeFailure(unit: Unit, userId: string, now: Date): Promise<void>;
  /** Both secrets and the failures. `changes_held_until` stays. */
  clearAuthenticator(unit: Unit, userId: string, now: Date): Promise<void>;
  listKeyUses(unit: Unit): Promise<KeyUse[]>;

  insertRecoveryCodes(unit: Unit, userId: string, codeHashes: readonly Buffer[]): Promise<void>;
  /** False if there is no such unused, unrevoked code. */
  useRecoveryCode(unit: Unit, userId: string, codeHash: Buffer, now: Date): Promise<boolean>;
  revokeRecoveryCodes(unit: Unit, userId: string, now: Date): Promise<void>;
  countRecoveryCodes(unit: Unit, userId: string): Promise<number>;

  /**
   * `password_set_at`, and for an `app` challenge `enrolled_at`, are copied from the user's rows
   * inside the statement. The caller holds the user's lock and has seen that the password is the one
   * it compared.
   */
  insertChallenge(unit: Unit, challenge: NewChallenge): Promise<void>;
  /** Ended ones included: the caller judges. */
  findChallenge(unit: Unit, tokenHash: Buffer): Promise<ChallengeRecord | null>;
  /** The challenge as it is now, locked. */
  lockChallenge(unit: Unit, challengeId: string): Promise<ChallengeRecord | null>;
  /** False if something else ended it first. */
  endChallenge(unit: Unit, challengeId: string, now: Date): Promise<boolean>;
  /** Every unended one that could still be used (§3.4). Answers how many. */
  endUserChallenges(unit: Unit, userId: string, now: Date): Promise<number>;
  /** Answers the challenge's count of wrong recovery codes. */
  addRecoveryFailure(unit: Unit, challengeId: string): Promise<number>;
}

export interface SessionRepository<Unit> {
  insertSession(unit: Unit, session: NewSession): Promise<{ sessionId: string; createdAt: Date }>;
  insertRefreshToken(unit: Unit, sessionId: string, tokenHash: Buffer, expiresAt: Date): Promise<void>;
  /** No lock: refresh and sign-out lock afterwards and read again. */
  findRefreshToken(unit: Unit, tokenHash: Buffer): Promise<RefreshRecord | null>;
  lockSession(unit: Unit, sessionId: string): Promise<void>;
  /** The user's live sessions and `alsoSessionId`, live or not, locked in one statement in id order. */
  lockSessions(unit: Unit, userId: string, alsoSessionId: string, now: Date): Promise<void>;
  rotateRefreshToken(unit: Unit, tokenId: string, now: Date): Promise<boolean>;
  /** The user's own session. */
  readSession(unit: Unit, userId: string, sessionId: string): Promise<SessionRecord | null>;
  withdrawReplacementRight(unit: Unit, sessionId: string): Promise<void>;
  listLiveSessions(unit: Unit, userId: string, now: Date): Promise<LiveSession[]>;

  /** False if it was already revoked. */
  revokeSession(unit: Unit, sessionId: string, reason: RevocationReason, now: Date): Promise<boolean>;
  /**
   * Every live session of the user, but the one excepted. Answers how many. `locked` says that
   * `lockSessions` already holds them.
   */
  revokeUserSessions(
    unit: Unit,
    userId: string,
    reason: RevocationReason,
    now: Date,
    options?: { readonly exceptSessionId?: string; readonly locked?: boolean },
  ): Promise<number>;
  /** The company's live sessions of a lower lifecycle version (UC2-20; ledger_worker). */
  revokeStaleSessions(unit: Unit, lifecycleVersion: number, reason: RevocationReason, now: Date): Promise<number>;

  /** One statement, for the platform's check of every request (§4.9). */
  readAuthority(unit: Unit, userId: string, sessionId: string): Promise<Authority | null>;
}

/** The password links, or the set-up links, or both. */
export type LinkScope = "password" | "two_factor" | "all";

export interface LinkRepository<Unit> {
  /** Expires the purpose's lifetime after the transaction's `now()` (§3.7). */
  insertLinkToken(
    unit: Unit,
    token: {
      readonly userId: string;
      readonly purpose: LinkPurpose;
      readonly tokenHash: Buffer;
      readonly addressHash: Buffer;
    },
  ): Promise<void>;
  findLinkToken(unit: Unit, tokenHash: Buffer): Promise<LinkTokenRecord | null>;
  /** False if it was used or superseded meanwhile. */
  markLinkUsed(unit: Unit, tokenId: string, now: Date): Promise<boolean>;
  /** Every token not yet used or superseded, expired ones included: the unique index counts them. */
  supersedeLinks(unit: Unit, userId: string, scope: LinkScope, now: Date): Promise<void>;
}

export type LinkCounterPurpose = "reset" | "invitation" | "two_factor";
export type AttemptPurpose = "sign_in" | LinkCounterPurpose;

/** The counters of an address. The table has no company, so it needs only a transaction. */
export interface AttemptRepository<Tx> {
  /** One statement: counts a sign-in attempt, unless the address is blocked (§4.5). */
  countSignIn(tx: Tx, addressHash: Buffer): Promise<Counted>;
  takeBackSignIn(tx: Tx, addressHash: Buffer, window: string): Promise<void>;
  /** Zero, unblocked, a new window. Always in the order of §5.4. */
  clearCounters(tx: Tx, addressHash: Buffer, purposes: readonly AttemptPurpose[], now: Date): Promise<void>;
  /** The database's clock, for a unit that has no company. */
  readNow(tx: Tx): Promise<Date>;
  /** The counter, made if there is none, and locked. */
  lockLinkCounter(tx: Tx, addressHash: Buffer, purpose: LinkCounterPurpose): Promise<LinkCounter>;
  saveLinkCounter(tx: Tx, addressHash: Buffer, purpose: LinkCounterPurpose, counter: LinkCounter): Promise<void>;
}
