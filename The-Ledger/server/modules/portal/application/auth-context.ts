import { randomBytes } from "node:crypto";
import type { DbTransaction, Logger, PortalAuthCapability, RunInTransaction, UnitOfWork } from "../../../platform";
import { ATTEMPT_BLOCK_MS, ATTEMPT_LIMIT, ATTEMPT_WINDOW_MS, SecretToken, type ResetBucketGate } from "../../identity";
import type {
  AccountRepository,
  AddressRepository,
  AttemptLimits,
  CredentialRepository,
  LinkCounterRepository,
  LinkRepository,
  SessionRepository,
  SignInCounterRepository,
} from "../domain/repositories";
import type { Clients } from "./context";
import { sha256 } from "./links";
import type { createLimitedLog } from "./limited-log";

// What the public routes' use cases share.

export interface AuthDependencies {
  readonly logger: Logger;
  readonly limitedLog: ReturnType<typeof createLimitedLog>;
  /** The portal's own, for the process (§4.7). */
  readonly resetBucket: ResetBucketGate;
  readonly run: RunInTransaction;
  readonly auth: PortalAuthCapability;
  readonly tenant: (uow: UnitOfWork) => Promise<{
    readonly status: "active" | "suspended" | "terminated";
    readonly lifecycleVersion: number;
  }>;
  readonly clients: Clients;
  readonly accounts: AccountRepository<UnitOfWork>;
  readonly addresses: AddressRepository<DbTransaction>;
  readonly credentials: CredentialRepository<UnitOfWork>;
  readonly sessions: SessionRepository<UnitOfWork>;
  readonly links: LinkRepository<UnitOfWork>;
  readonly counters: LinkCounterRepository<DbTransaction>;
  readonly attempts: SignInCounterRepository<DbTransaction>;
}

/** The request of a public route or a password turn. */
export type ApiRequest = Parameters<PortalAuthCapability["systemContext"]>[0];

export const ATTEMPT_LIMITS: AttemptLimits = Object.freeze({
  limit: ATTEMPT_LIMIT,
  windowMs: ATTEMPT_WINDOW_MS,
  blockMs: ATTEMPT_BLOCK_MS,
});

export function newToken(companyId: string): { token: SecretToken; hash: Buffer } {
  const token = SecretToken.fromRandom(companyId, randomBytes(32));
  return { token, hash: sha256(token.randomBytes()) };
}

/** Called before a password turn is joined, so that a waiting request holds no parsed body. */
export function dropBody(req: ApiRequest): void {
  (req as { body?: unknown }).body = undefined;
}
