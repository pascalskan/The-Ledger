import { createHash, randomBytes } from "node:crypto";
import {
  ForbiddenError,
  NotFoundError,
  ServiceBusyError,
  type AuthCapability,
  type DbTransaction,
  type EmailCapability,
  type ExecutionContext,
  type Logger,
  type RunInTransaction,
  type UnitOfWork,
  type VerifiedUser,
} from "../../../platform";
import type { SignInFacts } from "../domain/records";
import type {
  AttemptRepository,
  CredentialRepository,
  LinkRepository,
  SessionRepository,
  TwoFactorRepository,
  UserRepository,
} from "../domain/repositories";
import { SecretToken } from "../domain/secret-token";
import type { createLimitedLog } from "./limited-log";
import type { ResetBucketGate } from "./reset-bucket";
import type { ArchivedEquipmentPort, ArchivedWorkPort } from "./ports";

// What every use case of the module shares.

/** What every process has, the script included: no capability. */
export interface CoreDependencies {
  readonly logger: Logger;
  readonly tenant: (uow: UnitOfWork) => Promise<{
    readonly status: "active" | "suspended" | "terminated";
    readonly lifecycleVersion: number;
    readonly legalName: string;
  }>;
  readonly users: UserRepository<UnitOfWork, DbTransaction>;
  readonly credentials: CredentialRepository<UnitOfWork>;
  readonly twoFactor: TwoFactorRepository<UnitOfWork>;
  readonly sessions: SessionRepository<UnitOfWork>;
  readonly links: LinkRepository<UnitOfWork>;
  readonly attempts: AttemptRepository<DbTransaction>;
}

/** The worker also sends e-mail. */
export interface WorkerDependencies extends CoreDependencies {
  readonly email: EmailCapability;
}

/** What the API has. */
export interface IdentityDependencies extends WorkerDependencies {
  readonly run: RunInTransaction;
  readonly auth: AuthCapability;
  readonly limitedLog: ReturnType<typeof createLimitedLog>;
  readonly clock: () => Date;
  /** UC2-06's limit for the whole process. */
  readonly resetBucket: ResetBucketGate;
  /** Absent until a module provides the port (§4.14). */
  readonly archivedWork?: ArchivedWorkPort;
  readonly archivedEquipment?: ArchivedEquipmentPort;
}

/** The request of a public route or a password turn. */
export type ApiRequest = Parameters<AuthCapability["systemContext"]>[0];

export const sha256 = (value: Uint8Array | string): Buffer => createHash("sha256").update(value).digest();

export function newToken(companyId: string): { token: SecretToken; hash: Buffer } {
  const token = SecretToken.fromRandom(companyId, randomBytes(32));
  return { token, hash: sha256(token.randomBytes()) };
}

/** What a box is bound to (§4.13, §4.15): an authenticator's secret to its user, a code to its challenge too. */
export function boxAad(userId: string, challengeId?: string): Buffer {
  const bound = challengeId === undefined ? userId : `email-code:${challengeId}:${userId}`;
  return Buffer.from(bound.toLowerCase(), "utf8");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A user id as a caller sent it: anything that is not one is an unknown user. */
export function userIdOf(raw: unknown, message?: string): string {
  if (typeof raw !== "string" || !UUID.test(raw)) throw new NotFoundError(message);
  return raw.toLowerCase();
}

/** The signed-in person of an authenticated request's context. */
export function actorOf(context: ExecutionContext) {
  const { actor, causation } = context;
  if (actor.kind !== "user" || causation !== null) throw new ForbiddenError();
  return actor;
}

/**
 * A unit as a user whose password or token has just been proven, with the user's row locked. The
 * context carries the role, which is read again under the lock: if it has changed, nothing is
 * written and the unit is run once more for the role it is now. A second difference answers 503.
 */
export async function asVerifiedUser<T>(
  deps: IdentityDependencies,
  req: ApiRequest,
  user: VerifiedUser,
  work: (uow: UnitOfWork, facts: SignInFacts | null) => Promise<T>,
): Promise<T> {
  let current = user;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const outcome = await deps.run(deps.auth.userContext(req, current), async (uow) => {
      await deps.users.lockUsers(uow, [current.userId]);
      const facts = await deps.users.readSignInFacts(uow, current.userId);
      if (facts !== null && facts.role !== current.role) return { role: facts.role };
      return { value: await work(uow, facts) };
    });
    if ("value" in outcome) return outcome.value as T;
    current = { ...current, role: outcome.role };
  }
  throw new ServiceBusyError();
}
