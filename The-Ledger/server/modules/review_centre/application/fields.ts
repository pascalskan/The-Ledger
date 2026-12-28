import type { z } from "zod";
import { ValidationError } from "../../../platform";

// A body or query against its strict schema (§6): refused before the unit opens, naming fields only.

const NAMED_MAX = 10;

export function fieldsOf<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const details: Record<string, string[]> = {};
  for (const issue of parsed.error.issues) {
    if (Object.keys(details).length === NAMED_MAX) break;
    const field = issue.path.join(".");
    if (issue.code === "unrecognized_keys") details.body = ["The request contains a field that is not allowed."];
    else if (field === "") details.body = ["Send the request details as JSON."];
    else details[field] = ["This field is missing or not valid."];
  }
  throw new ValidationError(undefined, details);
}
