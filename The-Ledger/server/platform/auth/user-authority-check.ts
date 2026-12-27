import { createExecutionContext, type CompanyId, type PlatformRole } from "../context/execution-context";
import { UnauthenticatedError } from "../errors/app-error";
import { UserAuthorityCheckError } from "../errors/platform-errors";
import type { Registries } from "../registry/build-registries";
import type { UserAuthority } from "../registry/platform-ports";
import { EXPIRED, NOT_AUTHENTICATED } from "./refusals";

// PA2-02, Phase 0 spec §4.11.5: after the tenant status check, every authenticated `/api/v1` request
// asks who the token's user and session are now. One unit under a system context, one port call, no
// cache. It fails closed, in the specification's order; no refusal says which check made it.

export const USER_AUTHORITY_COMPONENT = "platform.userAuthority";
export const USER_AUTHORITY_STATEMENT_TIMEOUT_MS = 2000;

/** What a verified platform token names. */
export interface TokenSubject {
  readonly companyId: CompanyId;
  readonly userId: string;
  readonly sessionId: string;
  readonly role: PlatformRole;
  readonly requestId?: string;
}

/** Resolves when the request may proceed as the token says; rejects with the refusal. */
export type CheckUser = (subject: TokenSubject, companyLifecycleVersion: number) => Promise<void>;

const unauthenticated = () => new UnauthenticatedError(NOT_AUTHENTICATED, { invalidToken: true });

export function createUserAuthorityCheck(registries: Pick<Registries, "runner" | "platformPorts">): CheckUser {
  async function read({ companyId, userId, sessionId, requestId }: TokenSubject): Promise<UserAuthority | null> {
    try {
      const port = registries.platformPorts.userAuthority();
      if (port === undefined) throw new Error("No module provides platform.userAuthority");
      const context = createExecutionContext({
        companyId,
        actor: { kind: "system", component: USER_AUTHORITY_COMPONENT },
        ...(requestId === undefined ? {} : { requestId }),
      });
      const authority = await registries.runner.run("platform", context, (uow) => port.check(uow, userId, sessionId), {
        statementTimeoutMs: USER_AUTHORITY_STATEMENT_TIMEOUT_MS,
        expireContextWhenClosed: true,
      });
      if (authority !== null && typeof authority !== "object") {
        throw new Error("platform.userAuthority returned no answer");
      }
      return authority;
    } catch (cause) {
      throw new UserAuthorityCheckError({ cause });
    }
  }

  return async (subject, companyLifecycleVersion) => {
    const authority = await read(subject);
    // 2: a missing or inactive user, or a session that is unknown, revoked or expired.
    if (authority === null || authority.status !== "active") throw unauthenticated();
    const { session } = authority;
    if (!session || session.live !== true) throw unauthenticated();
    // 3: versions that cannot be compared.
    if (!Number.isInteger(session.tenantLifecycleVersion) || !Number.isInteger(companyLifecycleVersion)) {
      throw new UserAuthorityCheckError({ cause: new Error("A lifecycle version is not an integer") });
    }
    // 4: a session older than the company's last suspension. A higher one passes: the cache may be behind.
    if (session.tenantLifecycleVersion < companyLifecycleVersion) throw unauthenticated();
    // 5: the role has changed since the token was signed: the client refreshes.
    if (authority.role !== subject.role) throw new UnauthenticatedError(EXPIRED, { code: "TOKEN_EXPIRED" });
  };
}
