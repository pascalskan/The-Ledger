import { createExecutionContext, type CompanyId } from "../context/execution-context";
import { UnauthenticatedError } from "../errors/app-error";
import { PortalAuthorityCheckError } from "../errors/platform-errors";
import type { Registries } from "../registry/build-registries";
import type { PortalAuthority } from "../registry/platform-ports";
import { NOT_AUTHENTICATED } from "./refusals";
import { USER_AUTHORITY_STATEMENT_TIMEOUT_MS } from "./user-authority-check";

// PA6a-03, Phase 0 spec §4.11.5: the portal's twin of the user authority check. After the tenant
// status check, every authenticated `/portal/v1` request asks what the token's account and session are
// now. One unit under a system context, one port call, no cache. It fails closed, a missing provider
// included, and a refusal is the one an ended staff session gets, saying nothing about which check.

export const PORTAL_AUTHORITY_COMPONENT = "platform.portalAuthority";
export const PORTAL_AUTHORITY_STATEMENT_TIMEOUT_MS = USER_AUTHORITY_STATEMENT_TIMEOUT_MS;

/** What a verified portal token names. */
export interface PortalSubject {
  readonly companyId: CompanyId;
  readonly accountId: string;
  readonly sessionId: string;
  readonly clientId: string;
  readonly requestId?: string;
}

/** Resolves when the request may proceed; rejects with the refusal. */
export type CheckPortalAccount = (subject: PortalSubject, companyLifecycleVersion: number) => Promise<void>;

const unauthenticated = (reason: string) =>
  new UnauthenticatedError(NOT_AUTHENTICATED, { invalidToken: true, reason });

export function createPortalAuthorityCheck(registries: Pick<Registries, "runner" | "platformPorts">): CheckPortalAccount {
  async function read({ companyId, accountId, sessionId, requestId }: PortalSubject): Promise<PortalAuthority | null> {
    try {
      const port = registries.platformPorts.portalAuthority();
      if (port === undefined) throw new Error("platform.portalAuthority has no provider");
      const context = createExecutionContext({
        companyId,
        actor: { kind: "system", component: PORTAL_AUTHORITY_COMPONENT },
        ...(requestId === undefined ? {} : { requestId }),
      });
      const authority = await registries.runner.run("platform", context, (uow) => port.check(uow, accountId, sessionId), {
        statementTimeoutMs: PORTAL_AUTHORITY_STATEMENT_TIMEOUT_MS,
        expireContextWhenClosed: true,
      });
      if (authority !== null && typeof authority !== "object") {
        throw new Error("platform.portalAuthority returned no answer");
      }
      return authority;
    } catch (cause) {
      throw new PortalAuthorityCheckError({ cause });
    }
  }

  return async (subject, companyLifecycleVersion) => {
    const authority = await read(subject);
    // 2: no such account, another client than the token's, or a session that is unknown or not live.
    if (authority === null) throw unauthenticated("portal_account_unknown");
    if (authority.clientId !== subject.clientId) throw unauthenticated("portal_client_mismatch");
    const { session } = authority;
    if (!session) throw unauthenticated("session_missing");
    if (session.live !== true) throw unauthenticated("session_not_live");
    // 3: versions that cannot be compared.
    if (!Number.isInteger(session.tenantLifecycleVersion) || !Number.isInteger(companyLifecycleVersion)) {
      throw new PortalAuthorityCheckError({ cause: new Error("A lifecycle version is not an integer") });
    }
    // 4: a session older than the company's last suspension. A higher one passes: the cache may be behind.
    if (session.tenantLifecycleVersion < companyLifecycleVersion) throw unauthenticated("older_than_suspension");
  };
}
