import type { Request, RequestHandler, Response } from "express";
import { AppError, ValidationError } from "../../../platform";
import { InvalidValueError, RefusedError, type FieldName, type RefusalCode, type RefusalSentence } from "../application/refusals";

// The domain's refusals as the errors of §6.4, in this one place.

const REFUSALS: Readonly<Record<RefusalCode, readonly [status: number, message: string]>> = {
  FORBIDDEN: [403, "You do not have permission to do that."],
  NOT_FOUND: [404, "The requested resource was not found."],
  SITE_NOT_FOUND: [404, "That site was not found."],
  ID_IN_USE: [409, "That id is already in use."],
  NO_DEPOT: [409, "Add a depot first."],
  DEFAULT_LOCATION: [409, "This is the default depot. Choose another first."],
  LOCATION_HOLDS_STOCK: [409, "This location still holds stock."],
  SITE_HAS_STORE: [409, "This site already has a store."],
  HOLDER_HAS_VAN: [409, "That person already holds a van."],
  INSUFFICIENT_STOCK: [409, "There is not enough stock there."],
  REQUEST_PENDING: [409, "A request of yours is already waiting."],
  REQUEST_NOT_PENDING: [409, "This request has already been decided."],
  REQUEST_LIMIT: [429, "Too many requests. Try again later."],
  ITEM_DISCONTINUED: [422, "This item is discontinued."],
  LOCATION_INACTIVE: [422, "This location is inactive."],
  SITE_ARCHIVED: [422, "This site is archived."],
  NOT_A_DEPOT: [422, "The default must be an active depot."],
  HOLDER_NOT_ALLOWED: [422, "That person cannot hold this."],
  LOCATION_NOT_AVAILABLE: [422, "That location cannot be used."],
  TARGET_NOT_FOUND: [404, "That person, job or site was not found."],
  NOT_YOUR_ASSIGNMENT: [403, "This assignment is not yours to change."],
  ASSET_ALREADY_ASSIGNED: [409, "This equipment is already assigned."],
  ASSIGNMENT_CHANGED: [409, "This assignment has already ended. Look again."],
  ASSIGNMENT_OPEN: [409, "End the assignment first."],
  ALREADY_IN_MAINTENANCE: [409, "This equipment is already in maintenance."],
  REQUEST_NOT_NEEDED: [422, "That is already the figure in force."],
  RATE_CHANGED: [409, "The figure has changed since you looked. Ask again."],
  ASSET_RETIRED: [422, "This equipment is retired."],
  ASSET_IN_MAINTENANCE: [422, "This equipment is in maintenance."],
  JOB_NOT_OPEN: [422, "This job is not open."],
};

const SENTENCES: Readonly<Record<RefusalSentence, string>> = {
  negativeLevel: "A level here is below zero. Bring it back to zero before closing this location.",
  declineOutdated: "The figure has changed since this was asked. Decline this request.",
};

/** Every field a domain value may be refused for: the type makes a name left out fail to compile. */
const FIELDS: Readonly<Record<FieldName, true>> = {
  againstPurchaseCostId: true,
  againstRateId: true,
  assetId: true,
  assignmentId: true,
  costModel: true,
  costRate: true,
  kind: true,
  maintenanceId: true,
  notes: true,
  purchaseCost: true,
  purchaseDate: true,
  replaces: true,
  serialNumber: true,
  targetType: true,
  workerId: true,
  category: true,
  cursor: true,
  description: true,
  fromLocationId: true,
  holderWorkerId: true,
  ids: true,
  itemId: true,
  jobId: true,
  locationId: true,
  madeBy: true,
  movementId: true,
  name: true,
  note: true,
  quantity: true,
  reason: true,
  reorderThreshold: true,
  requestId: true,
  siteId: true,
  sku: true,
  status: true,
  toLocationId: true,
  transferId: true,
  type: true,
  unit: true,
  unitCost: true,
  updateCatalogueCost: true,
};

/** Anything else, an `AppError` of the platform's or a port's included, passes unchanged. */
export function toHttpError(error: unknown): unknown {
  if (error instanceof RefusedError) {
    const [status, message] = REFUSALS[error.code];
    const said = error.sentence === undefined ? message : SENTENCES[error.sentence];
    return new AppError(error.code, status, said, error.details);
  }
  if (error instanceof InvalidValueError && Object.hasOwn(FIELDS, error.field)) {
    return new ValidationError(undefined, { [error.field]: [error.message] });
  }
  return error;
}

/** A route's handler, with every refusal mapped. */
export const handle =
  (work: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  async (req, res, next) => {
    try {
      await work(req, res);
    } catch (error) {
      // A limit's refusal says when to try again; the platform sets the header for none of them.
      const wait = error instanceof RefusedError ? error.details?.retryAfterSeconds : undefined;
      if (typeof wait === "number") res.setHeader("Retry-After", String(wait));
      next(toHttpError(error));
    }
  };
