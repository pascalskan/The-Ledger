import type { Request } from "express";
import type { Logger } from "pino";
import type { DbPool } from "../db/client";
import { runUnitWithoutCompany, type DbTransaction } from "../db/unit-of-work";
import type {
  Passwords,
  PortalAccessTokenClaims,
  PortalAuthCapability,
  VerifiedPortalAccount,
} from "../registry/capabilities";
import { requestContext } from "./auth-capability";
import { signPortalToken, type JoseSigningKey } from "./jwt";

// PA6a-01, Phase 0 §4.11.3: what `deps.portalAuth` is. Built in the API only, for `portal`. It holds
// the portal's signing key and nothing of the staff's: no member of it can sign a platform token or
// make a staff user's context, and `deps.auth` has no member that does the portal's.

/** The component of the system context `systemContext` answers. */
export const PORTAL_AUTH_COMPONENT = "platform.portalAuth";
/** PA6a-08: how many places of the password queue the portal may hold, waiting or working. */
export const PORTAL_PASSWORD_PLACES = 5;

export interface PortalAuthCapabilityInput {
  readonly pool: DbPool;
  readonly logger: Logger;
  /** The API's lock timeout, carried by the unit with no company as by every other unit. */
  readonly lockTimeoutMs: number | undefined;
  /** The portal's HS256 secret. */
  readonly tokenKey: JoseSigningKey;
  /** The queue's portal share, not the whole queue. */
  readonly passwords: Passwords;
}

export function createPortalAuthCapability(input: PortalAuthCapabilityInput): PortalAuthCapability {
  const unit = {
    pool: input.pool,
    logger: input.logger,
    ...(input.lockTimeoutMs === undefined ? {} : { defaultLockTimeoutMs: input.lockTimeoutMs }),
  };
  return Object.freeze({
    runWithoutCompany: <T>(work: (tx: DbTransaction) => Promise<T>) => runUnitWithoutCompany(unit, work),
    systemContext: (req: Request, companyId: string) =>
      requestContext(req, companyId, { kind: "system", component: PORTAL_AUTH_COMPONENT }),
    // Named fields only: nothing else a caller puts on the object reaches the actor.
    accountContext: (req: Request, account: VerifiedPortalAccount) =>
      requestContext(req, account.companyId, {
        kind: "portal_user",
        portalAccountId: account.accountId,
        clientId: account.clientId,
        role: "client",
      }),
    async signPortalToken(claims: PortalAccessTokenClaims) {
      return signPortalToken(claims, input.tokenKey);
    },
    passwords: input.passwords,
  });
}
