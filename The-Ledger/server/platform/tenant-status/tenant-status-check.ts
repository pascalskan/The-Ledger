import { NOT_AUTHENTICATED, type CheckTenant } from "../auth/tenant-context";
import { AppError, UnauthenticatedError } from "../errors/app-error";
import { TenantStatusLookupError } from "../errors/platform-errors";
import type { TenantStatus } from "../registry/platform-ports";
import type { TenantStatusCache } from "./tenant-status-cache";

// PA-02, Phase 1 spec section 5.6 (4): the decision on a looked-up status. Only "active" lets the
// request on. A lookup that fails, for whatever reason, fails closed with a 500.

export function createTenantStatusCheck(cache: Pick<TenantStatusCache, "get">): CheckTenant {
  return async (companyId) => {
    let status: TenantStatus | null;
    try {
      status = await cache.get(companyId);
    } catch (cause) {
      // A new wrapper per request: requests sharing one lookup share its rejection.
      throw new TenantStatusLookupError({ cause });
    }
    switch (status) {
      case "active":
        return;
      case "suspended":
        throw new AppError("TENANT_SUSPENDED", 403, "This account is suspended.");
      case "terminated":
        throw new AppError("TENANT_TERMINATED", 403, "This account has been closed.");
      case null:
        // A validly signed token that names no company is treated as an invalid token.
        throw new UnauthenticatedError(NOT_AUTHENTICATED, { invalidToken: true });
      default:
        throw new TenantStatusLookupError({ cause: new Error("Unknown tenant status") });
    }
  };
}
