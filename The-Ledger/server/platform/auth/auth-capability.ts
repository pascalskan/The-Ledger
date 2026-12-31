import type { Request } from "express";
import type { Logger } from "pino";
import type { TwoFactorKey } from "../config";
import { expireWithResponse } from "../context/expire-with-response";
import {
  createExecutionContext,
  expireContext,
  toCompanyId,
  type Actor,
  type ExecutionContext,
} from "../context/execution-context";
import type { DbPool } from "../db/client";
import { runUnitWithoutCompany, type DbTransaction } from "../db/unit-of-work";
import { logContextOf } from "../http/request-id";
import type { AccessTokenClaims, AuthCapability, Passwords, VerifiedUser } from "../registry/capabilities";
import { signPlatformToken, type PlatformKeys } from "./jwt";
import { createSecretBox } from "./secret-box";

// PA2-01, Phase 0 §4.11.3: what `deps.auth` is. Built in the API only, for the modules the platform
// lists. The module never holds the signing key, a two-factor key or a way to build any context but
// these.

/** The component of the system context `systemContext` answers. */
export const AUTH_COMPONENT = "platform.auth";
/** The longest a `runForSend` context lasts. */
export const SEND_CONTEXT_LIMIT_MS = 30_000;

export interface AuthCapabilityInput {
  readonly pool: DbPool;
  readonly logger: Logger;
  /** The API's lock timeout, carried by the unit with no company as by every other unit. */
  readonly lockTimeoutMs: number | undefined;
  readonly tokenKeys: Pick<PlatformKeys, "privateKey">;
  readonly twoFactorKeys: readonly TwoFactorKey[];
  readonly passwords: Passwords;
}

function contextFor(req: Request, companyId: string, actor: Actor): ExecutionContext {
  const requestId = logContextOf(req)?.requestId;
  return createExecutionContext({
    companyId: toCompanyId(companyId),
    actor,
    ...(requestId === undefined ? {} : { requestId }),
  });
}

/** Ends with the request's response, as the token middleware's context does. Platform-internal. */
export function requestContext(req: Request, companyId: string, actor: Actor): ExecutionContext {
  // Without the response the context could never expire.
  if (req.res === undefined) throw new Error("A request context needs the request's response");
  const context = contextFor(req, companyId, actor);
  expireWithResponse(context, req.res);
  return context;
}

const userActor = (user: VerifiedUser): Actor => ({ kind: "user", userId: user.userId, role: user.role });

export function createAuthCapability(input: AuthCapabilityInput): AuthCapability {
  const box = createSecretBox(input.twoFactorKeys);
  const unit = {
    pool: input.pool,
    logger: input.logger,
    ...(input.lockTimeoutMs === undefined ? {} : { defaultLockTimeoutMs: input.lockTimeoutMs }),
  };
  return Object.freeze({
    runWithoutCompany: <T>(work: (tx: DbTransaction) => Promise<T>) => runUnitWithoutCompany(unit, work),
    systemContext: (req: Request, companyId: string) =>
      requestContext(req, companyId, { kind: "system", component: AUTH_COMPONENT }),
    userContext: (req: Request, user: VerifiedUser) => requestContext(req, user.companyId, userActor(user)),
    async signAccessToken(claims: AccessTokenClaims) {
      if (claims.sid === undefined) throw new Error("A platform access token needs its session id");
      return signPlatformToken(claims, input.tokenKeys);
    },
    seal: box.seal,
    open: box.open,
    passwords: input.passwords,
    async runForSend<T>(req: Request, user: VerifiedUser, work: (context: ExecutionContext) => Promise<T>) {
      // Not tied to the response: it lasts until the work settles, within the limit.
      const context = contextFor(req, user.companyId, userActor(user));
      const limit = setTimeout(() => expireContext(context), SEND_CONTEXT_LIMIT_MS);
      limit.unref();
      try {
        return await work(context);
      } finally {
        clearTimeout(limit);
        expireContext(context);
      }
    },
  });
}
