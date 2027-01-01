import type { Request, RequestHandler } from "express";
import {
  createExecutionContext,
  toCompanyId,
  type Actor,
  type CompanyId,
} from "../context/execution-context";
import { expireWithResponse } from "../context/expire-with-response";
import { setRequestContext } from "../context/request-store";
import { runWithLogContext, type LogContext } from "../context/request-context";
import { UnauthenticatedError } from "../errors/app-error";
import { TokenCheckError } from "../errors/platform-errors";
import { logContextOf } from "../http/request-id";
import type { AuthKeys } from "./keys";
import {
  TokenExpiredError,
  TokenInvalidError,
  verifyPlatformToken,
  verifyPortalToken,
  type PlatformTokenClaims,
  type PortalTokenClaims,
} from "./jwt";
import { EXPIRED, NOT_AUTHENTICATED } from "./refusals";
import type { CheckPortalAccount } from "./portal-authority-check";
import type { CheckUser } from "./user-authority-check";
import type { PortalRequestLimit } from "../http/portal-request-limit";

// PS-10 and PS-11, Phase 0 spec §4.3: the token middleware that builds the tenant context.
//
// The Authorization header must match exactly `Bearer <three base64url segments>`: the
// scheme in that case, one space, at most 4 096 characters. Anything else is a 401 before
// any parsing (R2-14). Tokens are never read from a cookie or a query parameter, and never
// logged. After verification and before any context exists, the tenant's status is checked
// (PA-02, Phase 1 section 5.6); a token that fails verification causes no lookup. A platform token
// then has its user and session checked (PA2-02, Phase 0 §4.11.5), a portal token its account and
// session (PA6a-03) inside its request limit (PA6a-09): a count of the session's requests before the
// check, and one of the account's accepted requests after it. No context exists until every check has
// passed. Role checks belong to the routes.
//
// Every refusal here with a 401 puts which check made it, a fixed code, on the request's log line
// (`authRefusal`); the answer does not say. Nothing of the token is logged.

const BEARER = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;
const MAX_HEADER_LENGTH = 4096;

export { NOT_AUTHENTICATED };

/** What goes on the request's log line, for an error that refuses here. */
function refusalOf(error: unknown): string | undefined {
  if (error instanceof UnauthenticatedError) return error.reason;
  return error instanceof TokenCheckError ? `token_check_failed:${error.fault}` : undefined;
}

/** The refusal of a token that did not verify. Anything the verifier did not judge is a fault of ours. */
function unverified(error: unknown): Error {
  if (error instanceof TokenExpiredError) {
    return new UnauthenticatedError(EXPIRED, { code: "TOKEN_EXPIRED", reason: "token_expired" });
  }
  if (error instanceof TokenInvalidError) {
    return new UnauthenticatedError(NOT_AUTHENTICATED, { invalidToken: true, reason: `token_invalid:${error.reason}` });
  }
  return error instanceof TokenCheckError ? error : new TokenCheckError(error);
}

/** Extracts the token, or undefined if the header is missing, too long, or not exactly `Bearer <jwt>`. */
function bearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (typeof header !== "string" || header.length > MAX_HEADER_LENGTH) return undefined;
  return BEARER.exec(header)?.[1];
}

/**
 * Resolves for an active tenant, with its lifecycle version; rejects with the error that refuses the
 * request.
 */
export type CheckTenant = (companyId: CompanyId) => Promise<number>;

interface Built {
  readonly companyId: string;
  readonly userId: string;
  readonly actor: Actor;
}

/** What follows the tenant check: resolves with the session id the handler may read, if any. */
type Admit<Claims> = (
  claims: Claims,
  companyId: CompanyId,
  companyLifecycleVersion: number,
  requestId: string | undefined,
) => Promise<string | undefined>;

function authenticator<Claims>(
  checkTenant: CheckTenant,
  verify: (token: string) => Promise<Claims>,
  toContext: (claims: Claims) => Built,
  admit: Admit<Claims> = async () => undefined,
): RequestHandler {
  return async (req, res, next) => {
    const log: LogContext = logContextOf(req) ?? {};
    const refuse = (error: unknown) => {
      const refusal = refusalOf(error);
      if (refusal !== undefined) log.authRefusal = refusal;
      next(error);
    };
    const token = bearerToken(req);
    if (token === undefined) {
      const reason = req.headers.authorization === undefined ? "no_token" : "authorization_malformed";
      refuse(new UnauthenticatedError(NOT_AUTHENTICATED, { reason }));
      return;
    }

    let claims: Claims;
    try {
      claims = await verify(token);
    } catch (error) {
      refuse(unverified(error));
      return;
    }

    // The claims have been through the Zod schema, so this cannot fail on shape; it still
    // goes through the factory, which is the only way to a genuine context.
    let built: Built;
    let companyId: CompanyId;
    try {
      built = toContext(claims);
      companyId = toCompanyId(built.companyId);
    } catch (error) {
      next(error);
      return;
    }
    // companyId and userId join the request's log context, so every later line (the request
    // line included) carries them: a refusal or a failed lookup names the company too.
    log.companyId = companyId;
    log.userId = built.userId;

    let sessionId: string | undefined;
    try {
      const version = await checkTenant(companyId);
      sessionId = await admit(claims, companyId, version, log.requestId);
    } catch (error) {
      refuse(error);
      return;
    }
    const context = createExecutionContext({
      companyId,
      actor: built.actor,
      ...(log.requestId === undefined ? {} : { requestId: log.requestId }),
    });

    expireWithResponse(context, res);

    setRequestContext(req, context, sessionId);
    runWithLogContext(log, () => next());
  };
}

/** PS-10: platform access tokens on `/api/v1`. */
export function createPlatformAuth(
  keys: Pick<AuthKeys, "platform">,
  checkTenant: CheckTenant,
  checkUser: CheckUser,
): RequestHandler {
  return authenticator<PlatformTokenClaims>(
    checkTenant,
    (token) => verifyPlatformToken(token, keys.platform),
    (claims) => ({
      companyId: claims.company_id,
      userId: claims.sub,
      actor: { kind: "user", userId: claims.sub, role: claims.role },
    }),
    async (claims, companyId, version, requestId) => {
      await checkUser(
        {
          companyId,
          userId: claims.sub,
          sessionId: claims.sid,
          role: claims.role,
          ...(requestId === undefined ? {} : { requestId }),
        },
        version,
      );
      return claims.sid;
    },
  );
}

/** PS-11: portal access tokens on `/portal/v1`. */
export function createPortalAuth(
  keys: Pick<AuthKeys, "portal">,
  checkTenant: CheckTenant,
  checkAccount: CheckPortalAccount,
  limit: PortalRequestLimit,
): RequestHandler {
  return authenticator<PortalTokenClaims>(
    checkTenant,
    (token) => verifyPortalToken(token, keys.portal),
    (claims) => ({
      companyId: claims.company_id,
      userId: claims.sub,
      actor: { kind: "portal_user", portalAccountId: claims.sub, clientId: claims.client_id, role: "client" },
    }),
    async (claims, companyId, version, requestId) => {
      const account = `account:${companyId}:${claims.sub}`;
      // Before the check, which is a unit on the pool staff share: an account over its limit opens none,
      // and one session at most a window's worth, whether it is live or ended and however its requests
      // arrive. The session is counted with no wait since the question about the account.
      limit.refuseIfSpent(account);
      limit.take(`session:${companyId}:${claims.sub}:${claims.sid}`);
      await checkAccount(
        {
          companyId,
          accountId: claims.sub,
          sessionId: claims.sid,
          clientId: claims.client_id,
          ...(requestId === undefined ? {} : { requestId }),
        },
        version,
      );
      // The account is counted after the check: a token whose session has ended cannot use up its allowance.
      limit.take(account);
      return claims.sid;
    },
  );
}
