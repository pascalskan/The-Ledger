import { createHash, randomBytes } from "node:crypto";
import {
  ForbiddenError,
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

// What every use case of the module shares.

export interface IdentityDependencies {
  readonly run: RunInTransaction;
  readonly auth: AuthCapability;
  readonly email: EmailCapability;
  readonly logger: Logger;
  readonly limitedLog: ReturnType<typeof createLimitedLog>;
  readonly clock: () => Date;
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
