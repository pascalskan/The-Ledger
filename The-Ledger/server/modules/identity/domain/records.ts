import type { LinkPurpose } from "./password-link";
import type { ChallengeMethod } from "./second-factor";
import type { Sensitive } from "./sensitive";
import type { DoctrineRole, UserStatus } from "./user";

// What the repositories read. Nothing here is a value an answer or a log may carry without a
// use case choosing it; the password hash cannot be printed at all.

/** Encrypted by the platform's box: the ciphertext and tag, the nonce and which key. */
export interface SealedValue {
  readonly keyId: string;
  readonly nonce: Buffer;
  readonly ciphertext: Buffer;
}

/** A user as a CEO, the script or the person sees one. */
export interface UserRecord {
  readonly userId: string;
  readonly displayName: string;
  readonly email: string;
  readonly addressHeld: boolean;
  readonly role: DoctrineRole;
  readonly status: UserStatus;
  readonly createdAt: Date;
  readonly activatedAt: Date | null;
  readonly deactivatedAt: Date | null;
  /** Set when an authenticator is confirmed, whatever the role now. */
  readonly confirmedAt: Date | null;
}

/** `position` is the place in the list: opaque text that keeps the full precision. */
export interface ListedUser extends UserRecord {
  readonly position: string;
}

export interface UserPosition {
  readonly position: string;
  readonly userId: string;
}

/** What a password or a code is judged against. */
export interface SignInFacts {
  readonly status: UserStatus;
  readonly role: DoctrineRole;
  readonly passwordHash: Sensitive | null;
  readonly passwordSetAt: Date | null;
  readonly confirmedAt: Date | null;
  readonly changesHeldUntil: Date | null;
}

export interface LockedUser {
  readonly userId: string;
  readonly status: UserStatus;
  readonly activatedAt: Date | null;
}

export interface UserContextRecord {
  readonly userId: string;
  readonly role: DoctrineRole;
  readonly status: UserStatus;
}

export interface NamedUser {
  readonly userId: string;
  readonly displayName: string;
}

export interface ActiveUser extends NamedUser {
  readonly role: DoctrineRole;
}

export interface LinkRecipient {
  readonly status: UserStatus;
  readonly role: DoctrineRole;
  readonly email: string;
}

export interface CeoAccount {
  readonly userId: string;
  readonly status: UserStatus;
  readonly createdAt: Date;
  readonly activatedAt: Date | null;
}

export interface AddressChange {
  readonly previousEmail: string;
  readonly newEmail: string;
  readonly changedBy: string | null;
  readonly changedAt: Date;
}

export interface EmailCodeRecord {
  readonly sends: readonly Date[];
  readonly lastSendAt: Date | null;
  readonly failures: readonly Date[];
  readonly refunds: readonly Date[];
}

export interface AuthenticatorRecord {
  readonly secret: SealedValue | null;
  readonly confirmedAt: Date | null;
  readonly pending: SealedValue | null;
  readonly pendingCreatedAt: Date | null;
  readonly pendingFromRecovery: boolean | null;
  readonly changesHeldUntil: Date | null;
  readonly failures: readonly Date[];
}

export interface KeyUse {
  readonly userId: string;
  readonly keyId: string;
}

export interface ChallengeRecord {
  readonly challengeId: string;
  readonly userId: string;
  readonly method: ChallengeMethod;
  readonly passwordSetAt: Date;
  readonly enrolledAt: Date | null;
  readonly passwordCheckedAt: Date;
  readonly code: SealedValue | null;
  readonly expiresAt: Date;
  readonly endedAt: Date | null;
}

/** A refresh token and its session. */
export interface RefreshRecord {
  readonly tokenId: string;
  readonly sessionId: string;
  readonly userId: string;
  readonly expiresAt: Date;
  readonly rotatedAt: Date | null;
  readonly sessionRevokedAt: Date | null;
  readonly sessionExpiresAt: Date;
  readonly lifecycleVersion: number;
}

export interface SessionRecord {
  readonly createdAt: Date;
  readonly mayReplaceAuthenticator: boolean;
}

export interface LiveSession {
  readonly sessionId: string;
  /** When its unrotated token was issued: the last refresh. */
  readonly tokenIssuedAt: Date;
}

export interface Authority {
  readonly status: UserStatus;
  readonly role: DoctrineRole;
  readonly sessionLive: boolean;
  /** The session's, or null if the user has no such session. */
  readonly lifecycleVersion: number | null;
}

export interface LinkTokenRecord {
  readonly tokenId: string;
  readonly userId: string;
  readonly purpose: LinkPurpose;
  readonly addressHash: Buffer;
  readonly expiresAt: Date;
  readonly usedAt: Date | null;
  readonly supersededAt: Date | null;
}

export interface NewSession {
  readonly userId: string;
  readonly lifecycleVersion: number;
  readonly absoluteExpiresAt: Date;
  readonly mayReplaceAuthenticator: boolean;
}

export interface NewChallenge {
  /** Chosen by the caller: an e-mailed code is sealed to it. */
  readonly challengeId: string;
  readonly userId: string;
  readonly tokenHash: Buffer;
  readonly method: ChallengeMethod;
  readonly passwordSetAt: Date;
  readonly enrolledAt: Date | null;
  readonly passwordCheckedAt: Date;
  readonly code: SealedValue | null;
}

