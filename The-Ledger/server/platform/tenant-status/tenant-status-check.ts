import { NOT_AUTHENTICATED, type CheckTenant } from "../auth/tenant-context";
import { AppError, UnauthenticatedError } from "../errors/app-error";
import { TenantStatusLookupError } from "../errors/platform-errors";
import type { TenantStatusAndVersion } from "../registry/platform-ports";
import type { TenantStatusCache } from "./tenant-status-cache";

// PA-02, Phase 1 spec section 5.6 (4): the decision on a looked-up status. Only "active" lets the
// request on, with the company's lifecycle version for the user authority check (Phase 0 §4.11.5).
// A lookup that fails, for whatever reason, fails closed: the request is refused, with a 500, or with
// a 503 where no database connection was free for the lookup.

export function createTenantStatusCheck(
  cache: Pick<TenantStatusCache<TenantStatusAndVersion | null>, "get">,
): CheckTenant {
  return async (companyId) => {
    let standing: TenantStatusAndVersion | null;
    try {
      standing = await cache.get(companyId);
    } catch (cause) {
      // A new wrapper per request: requests sharing one lookup share its rejection.
      throw new TenantStatusLookupError({ cause });
    }
    if (standing === null) {
      // A validly signed token that names no company is treated as an invalid token.
      throw new UnauthenticatedError(NOT_AUTHENTICATED, { invalidToken: true, reason: "unknown_company" });
    }
    switch (standing.status) {
      case "active":
        return standing.lifecycleVersion;
      case "suspended":
        throw new AppError("TENANT_SUSPENDED", 403, "This account is suspended.");
      case "terminated":
        throw new AppError("TENANT_TERMINATED", 403, "This account has been closed.");
      default:
        throw new TenantStatusLookupError({ cause: new Error("Unknown tenant status") });
    }
  };
}
