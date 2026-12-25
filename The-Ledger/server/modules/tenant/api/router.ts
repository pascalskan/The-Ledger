import { Router, type Request, type RequestHandler, type Response } from "express";
import {
  AppError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  type ModuleDeps,
  type UnitOfWork,
} from "../../../platform";
import { assertCeoOfOwnCompany } from "../application/authority";
import {
  InvalidValueError,
  NotAuthorisedError,
  TenantNotActiveError,
  TenantNotFoundError,
  type ConfigurationView,
  type UpdateConfigurationInput,
  type UpdateConfigurationResult,
} from "../application/configuration-service";
import { nothingToChange, parseConfigurationPatch } from "./configuration-schema";

// `/api/v1/tenant` (Phase 1 spec §6): the signed-in CEO's own company configuration and nothing
// else. No route takes a company: it is the token's.

export interface ConfigurationUseCases {
  readonly get: (uow: UnitOfWork) => Promise<ConfigurationView>;
  readonly update: (uow: UnitOfWork, input: UpdateConfigurationInput) => Promise<UpdateConfigurationResult>;
}

/** The domain errors these two use cases raise, as the platform's. Anything else passes unchanged. */
export function toHttpError(error: unknown): unknown {
  if (error instanceof NotAuthorisedError) return new ForbiddenError();
  if (error instanceof TenantNotActiveError) {
    const code = error.status === "suspended" ? "TENANT_SUSPENDED" : "TENANT_TERMINATED";
    return new AppError(code, 403, error.message);
  }
  if (error instanceof TenantNotFoundError) return new NotFoundError();
  if (error instanceof InvalidValueError) {
    // "configuration" is UC-06's name for an empty set of fields.
    return error.field === "configuration"
      ? nothingToChange()
      : new ValidationError(undefined, { [error.field]: [error.message] });
  }
  return error;
}

const data = (configuration: ConfigurationView) => ({
  companyId: configuration.companyId,
  legalName: configuration.legalName,
  address: configuration.address,
  contactEmail: configuration.contactEmail,
  contactPhone: configuration.contactPhone,
  website: configuration.website,
  defaultCurrency: configuration.defaultCurrency,
  isDemo: configuration.isDemo,
  updatedAt: configuration.updatedAt.toISOString(),
});

export function createTenantRouter(deps: ModuleDeps, useCases: ConfigurationUseCases): Router {
  // Before the body is looked at, so no validation detail reaches a role that may not use the route.
  const ceoOnly: RequestHandler = (req, _res, next) => {
    try {
      assertCeoOfOwnCompany(deps.contextOf(req));
      next();
    } catch (error) {
      next(toHttpError(error));
    }
  };

  const answer =
    (work: (req: Request) => Promise<ConfigurationView>) =>
    async (req: Request, res: Response): Promise<void> => {
      try {
        res.json({ data: data(await work(req)) });
      } catch (error) {
        throw toHttpError(error);
      }
    };

  const router = Router();
  // Express would answer these two by itself. Every method but GET and PATCH is "not found".
  router.use((req, _res, next) => next(req.method === "HEAD" || req.method === "OPTIONS" ? "router" : undefined));
  router
    .route("/configuration")
    .get(
      ceoOnly,
      answer((req) => deps.runInTransaction(deps.contextOf(req), useCases.get)),
    )
    .patch(
      ceoOnly,
      answer(async (req) => {
        const input = parseConfigurationPatch(req.body);
        const result = await deps.runInTransaction(deps.contextOf(req), (uow) => useCases.update(uow, input));
        return result.configuration;
      }),
    );
  return router;
}
