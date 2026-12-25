import { isScriptRuntimeContext, type ExecutionContext, type Logger } from "../../../platform";
import { NotAuthorisedError } from "../domain/errors";

// Who may do what (Phase 1 spec §4.4, §5.2). Both checks run first in a use case, before any SQL.

export type AdminCommand = "provision" | "suspend" | "reactivate" | "terminate" | "change-plan" | "show";

/** The operator script's own context, and nothing else: the brand is what cannot be imitated. */
export function assertPlatformAdministrator(ctx: ExecutionContext): void {
  if (
    ctx.actor.kind !== "system" ||
    ctx.actor.component !== "tenant-cli" ||
    ctx.causation !== null ||
    !isScriptRuntimeContext(ctx)
  ) {
    throw new NotAuthorisedError();
  }
}

export function assertCeoOfOwnCompany(ctx: ExecutionContext): void {
  if (ctx.actor.kind !== "user" || ctx.actor.role !== "ceo" || ctx.causation !== null) {
    throw new NotAuthorisedError();
  }
}

/** The administrator check of the six script use cases, which log each refusal once. */
export function requirePlatformAdministrator(ctx: ExecutionContext, command: AdminCommand, logger: Logger): void {
  try {
    assertPlatformAdministrator(ctx);
  } catch (error) {
    // Never an id of a person: for anything but a system actor, only the kind of actor.
    const component = ctx.actor.kind === "system" ? ctx.actor.component : ctx.actor.kind;
    logger.warn({ component, command, companyId: ctx.companyId }, "Tenant administration refused");
    throw error;
  }
}
