import { z } from "zod";
import { ValidationError } from "../../../platform";
import type { ApiRequest } from "./context";

// The fields of every use case that takes a password turn, with the limits of §6.2. A request
// waiting in the queue holds only these: a body of another shape or size never joins it.

const password = z.string().min(1).max(256);
const token = z.string().max(128);
const code = z.string().max(32);

export const signInFields = z.strictObject({ email: z.string().max(254), password });
export const setupFields = z.strictObject({ token, password });
export const setupConfirmFields = z.strictObject({ token, password, code });
/** §4.12: each may be absent, and is then answered as required. */
export const proofFields = z.strictObject({
  currentPassword: password.optional(),
  code: code.optional(),
  recoveryCode: code.optional(),
});
export type ProofFields = z.infer<typeof proofFields>;

/** A copy that holds nothing else, or `400`. Zod's messages never leave. */
export function fieldsOf<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new ValidationError(undefined, { body: ["Send the request details as JSON."] });
  return parsed.data;
}

/** Called before a turn is joined, so that a waiting request holds no parsed body. */
export function dropBody(req: ApiRequest): void {
  (req as { body?: unknown }).body = undefined;
}

// The users' routes. The domain's value objects judge what each field holds; these only bound it.
const role = z.string().max(16);
const email = z.string().max(320);
const again = { currentPassword: password.optional(), code: code.optional() };

export const createUserFields = z.strictObject({ displayName: z.string().max(1000), email, role, ...again });
export const changeRoleFields = z.strictObject({ role, ...again });
export const reactivateFields = z.strictObject({ role, email: email.optional(), ...again });

// The two password-reset routes. The token and password rules are the domain's.
export const resetRequestFields = z.strictObject({ email });
export const setPasswordFields = z.strictObject({ token, password });
