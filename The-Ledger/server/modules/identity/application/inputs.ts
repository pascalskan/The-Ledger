import { z } from "zod";
import { ValidationError } from "../../../platform";
import type { ApiRequest } from "./context";

// The fields of every use case that takes a password turn, with the limits of §6.2. A request
// waiting in the queue holds only these: a body of another shape or size never joins it.

const password = z.string().min(1).max(256);
/** A link, a challenge or a set-up token, and a code: the routes' own schemas take these two too. */
export const token = z.string().max(128);
export const code = z.string().max(32);

export const signInFields = z.strictObject({ email: z.string().max(254), password });
export const setupFields = z.strictObject({ setupToken: token, password });
export const setupConfirmFields = z.strictObject({ setupToken: token, password, code });
/** §4.12: each may be absent, and is then answered as required. */
export const proofFields = z.strictObject({
  currentPassword: password.optional(),
  code: code.optional(),
  recoveryCode: code.optional(),
});
export type ProofFields = z.infer<typeof proofFields>;

export const notJson = (): ValidationError =>
  new ValidationError(undefined, { body: [SEND_JSON] });

const SEND_JSON = "Send the request details as JSON.";

/** The sentence for a field of the wrong shape; the rules of a value are the domain's. */
function sentenceOf(field: string, tooLong: boolean): string {
  if (field === "email") return "Enter a valid email address.";
  if (field === "role") return "Choose a role.";
  if (tooLong) return field.toLowerCase().endsWith("password") ? "This password is too long." : "This text is too long.";
  return "Enter text.";
}

/** Zod's own messages and paths never leave this function. Only a field of the schema is named. */
function detailsOf(issues: readonly z.ZodIssue[]): Record<string, string[]> {
  const details: Record<string, string[]> = {};
  for (const issue of issues) {
    const [name] = issue.path;
    if (typeof name === "string") details[name] = [sentenceOf(name, issue.code === z.ZodIssueCode.too_big)];
    else if (issue.code === z.ZodIssueCode.unrecognized_keys) {
      details.body = ["The request contains a field that is not allowed."];
    } else details.body = [SEND_JSON];
  }
  return details;
}

/** A copy that holds nothing else, or `400`. */
export function fieldsOf<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw notJson();
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  // `{}` where a field is needed is answered as no body at all (§6.2).
  if (Object.keys(input).length === 0) throw notJson();
  throw new ValidationError(undefined, detailsOf(parsed.error.issues));
}

/** Called before a turn is joined, so that a waiting request holds no parsed body. */
export function dropBody(req: ApiRequest): void {
  (req as { body?: unknown }).body = undefined;
}

// The users' routes. The domain's value objects judge what each field holds; these only bound it.
const role = z.string().max(16);
const email = z.string().max(254);
const again = { currentPassword: password.optional(), code: code.optional() };

export const createUserFields = z.strictObject({ displayName: z.string().max(200), email, role, ...again });
export const changeRoleFields = z.strictObject({ role, ...again });
export const reactivateFields = z.strictObject({ role, email: email.optional(), ...again });

// The two password-reset routes. The token and password rules are the domain's.
export const resetRequestFields = z.strictObject({ email });
// Whatever is no text reaches the domain as none, which answers with the rule's own sentence.
const newPassword = z.preprocess((value) => (typeof value === "string" ? value : ""), z.string().max(256));
export const setPasswordFields = z.strictObject({ token, password: newPassword });
