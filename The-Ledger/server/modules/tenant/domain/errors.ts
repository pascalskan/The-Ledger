import type { CompanyStatus } from "./company-status";

// Phase 1 spec §4.1. The API layer and the script map these. Messages are fixed British English
// and never contain the value that was refused (§6.3).

export class NotAuthorisedError extends Error {
  override readonly name = "NotAuthorisedError";
  constructor() {
    super("You are not authorised to do this.");
  }
}

export class ConfirmationMismatchError extends Error {
  override readonly name = "ConfirmationMismatchError";
  constructor() {
    super("The confirmation does not match the company.");
  }
}

export class InvalidTenantTransitionError extends Error {
  override readonly name = "InvalidTenantTransitionError";
  constructor(readonly currentStatus: CompanyStatus) {
    super("This change is not allowed for the company's current status.");
  }
}

export class TenantNotActiveError extends Error {
  override readonly name = "TenantNotActiveError";
  constructor(readonly status: Exclude<CompanyStatus, "active">) {
    super(status === "suspended" ? "This account is suspended." : "This account has been closed.");
  }
}

export class TenantNotFoundError extends Error {
  override readonly name = "TenantNotFoundError";
  constructor() {
    super("The company was not found.");
  }
}

export class PlanNotFoundError extends Error {
  override readonly name = "PlanNotFoundError";
  constructor() {
    super("The plan was not found.");
  }
}

export class PlanNotAssignableError extends Error {
  override readonly name = "PlanNotAssignableError";
  constructor() {
    super("This plan can no longer be assigned.");
  }
}

/** An installation holds one company (D-18). */
export class CompanyAlreadyExistsError extends Error {
  override readonly name = "CompanyAlreadyExistsError";
  constructor() {
    super(
      "This system already holds a company. Nothing was changed. Each company has its own installation and database: set up a new one for the new company.",
    );
  }
}

export class SecondCompanyNotAllowedError extends Error {
  override readonly name = "SecondCompanyNotAllowedError";
  constructor() {
    super("Adding a second company is allowed only against a test database. Nothing was changed.");
  }
}

export class SamePlanError extends Error {
  override readonly name = "SamePlanError";
  constructor() {
    super("The company is already on this plan.");
  }
}

export type InvalidValueRule =
  | "type"
  | "required"
  | "too_long"
  | "forbidden_characters"
  | "format";

export class InvalidValueError extends Error {
  override readonly name = "InvalidValueError";
  constructor(
    readonly field: string,
    readonly rule: InvalidValueRule,
    message: string,
  ) {
    super(message);
  }
}
