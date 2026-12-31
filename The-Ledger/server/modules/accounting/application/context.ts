import { z } from "zod";
import {
  AppError,
  ForbiddenError,
  ValidationError,
  type ExecutionContext,
  type RunInTransaction,
  type UnitOfWork,
  type UserAuthorityPort,
} from "../../../platform";
import { may, rolesFor, type Act } from "../domain/access-policy";
import { holdsCredentialField } from "../domain/credentials";
import type { AccountingAdapter } from "../domain/providers";
import type { RowRepository, SettingsRepository } from "../domain/change-store";

// What every use case of the module shares, and all the API layer takes from below it.

export { may, type Act };

export interface Dependencies {
  readonly run: RunInTransaction;
  readonly authority: UserAuthorityPort;
  readonly settings: SettingsRepository<UnitOfWork>;
  readonly rows: RowRepository<UnitOfWork>;
  /** The factory's option (§4.2). The real registry gives none. */
  readonly simulated: AccountingAdapter | undefined;
  /** Dates "today". */
  readonly now: () => Date;
}

/** The signed-in person's id, or 403 if the act is not theirs: decided before any input is read. */
export function actorFor(context: ExecutionContext, act: Act): string {
  const { actor, causation } = context;
  if (actor.kind !== "user" || causation !== null || !may(actor.role, act)) throw new ForbiddenError();
  return actor.userId.toLowerCase();
}

/** First in every command's unit: the acting user's row, locked and confirmed (§4.9). */
export const confirmActor = (deps: Pick<Dependencies, "authority">, uow: UnitOfWork, act: Act): Promise<void> =>
  deps.authority.lockAndConfirm(uow, rolesFor(act));

/** §4.10. Called after the role check and before the input is parsed. The value is never repeated. */
export function refuseCredentials(input: unknown): void {
  if (holdsCredentialField(input)) {
    throw new AppError("CREDENTIALS_NOT_ACCEPTED", 400, "Keys and passwords for other software are not accepted.");
  }
}

export function parsed<Output, Input>(schema: z.ZodType<Output, z.ZodTypeDef, Input>, input: unknown, name: string): Output {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const details: Record<string, string[]> = {};
  for (const issue of result.error.issues) details[issue.path.join(".") || name] = [issue.message];
  throw new ValidationError(undefined, details);
}

/** Every field's message is our own: a refusal never repeats what was sent. */
export const says = (message: string) => ({ errorMap: () => ({ message }) });

/** A real day, `YYYY-MM-DD`, so that the cast in the database cannot fail. */
export const day = z
  .string(says("Use a date written YYYY-MM-DD."))
  .regex(/^(?!0000)\d{4}-\d\d-\d\d$/, "Use a date written YYYY-MM-DD.")
  .refine((text) => {
    const time = Date.parse(`${text}T00:00:00Z`);
    return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text);
  }, "Use a date written YYYY-MM-DD.");

/** Today, as a UTC day. */
export const today = (deps: Pick<Dependencies, "now">): string => deps.now().toISOString().slice(0, 10);

/** `sendFrom` is never after today (§5). */
export function refuseFutureDay(deps: Pick<Dependencies, "now">, sendFrom: string | null | undefined): void {
  if (sendFrom != null && sendFrom > today(deps)) {
    throw new ValidationError(undefined, { sendFrom: ["This date cannot be after today."] });
  }
}

/** `simulated: true` for an entry about providers, when one of them is the simulated one (§8). */
export const simulatedIf = (...providers: readonly (string | null)[]): Record<string, true> =>
  providers.includes("simulated") ? { simulated: true } : {};
