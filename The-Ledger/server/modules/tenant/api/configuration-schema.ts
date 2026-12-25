import { z } from "zod";
import { ValidationError } from "../../../platform";
import { configurationFieldProblem, type ConfigurationField } from "../application/configuration-fields";
import type { UpdateConfigurationInput } from "../application/configuration-service";

// The PATCH body (Phase 1 spec §6.2) and the sanitised details of a refused one (§6.3): only the
// five field names and `body` are ever named, and every message is fixed.

export const NOTHING_TO_CHANGE = "Send at least one field to change, as JSON.";
export const FIELD_NOT_ALLOWED = "The request contains a field that is not allowed.";

const field = (name: ConfigurationField) =>
  z.string().superRefine((value, context) => {
    const problem = configurationFieldProblem(name, value);
    if (problem !== undefined) context.addIssue({ code: z.ZodIssueCode.custom, message: problem });
  });

const FIELDS = {
  legalName: field("legalName").optional(),
  address: field("address").nullable().optional(),
  contactEmail: field("contactEmail").nullable().optional(),
  contactPhone: field("contactPhone").nullable().optional(),
  website: field("website").nullable().optional(),
};

export const configurationPatchSchema = z.strictObject(FIELDS);

function refused(details: Record<string, string[]>): ValidationError {
  return new ValidationError(undefined, details);
}

export const nothingToChange = (): ValidationError => refused({ body: [NOTHING_TO_CHANGE] });

/** Zod's own messages and paths never leave this function. */
function detailsOf(issues: readonly z.ZodIssue[]): Record<string, string[]> {
  const details: Record<string, string[]> = {};
  for (const issue of issues) {
    const [name] = issue.path;
    if (typeof name === "string" && Object.hasOwn(FIELDS, name)) {
      // Besides our own rules, the only issue a field can have is its type.
      details[name] = [issue.code === z.ZodIssueCode.custom ? issue.message : "Enter text."];
    } else {
      details.body = [FIELD_NOT_ALLOWED];
    }
  }
  return details;
}

/**
 * The input of UC-06, or a ValidationError. `body` is undefined when there was no body or it was
 * not sent as JSON, which is refused like any other body with nothing to change.
 */
export function parseConfigurationPatch(body: unknown): UpdateConfigurationInput {
  if (typeof body !== "object" || body === null || Array.isArray(body) || Object.keys(body).length === 0) {
    throw nothingToChange();
  }
  const parsed = configurationPatchSchema.safeParse(body);
  if (!parsed.success) throw refused(detailsOf(parsed.error.issues));
  return parsed.data;
}
