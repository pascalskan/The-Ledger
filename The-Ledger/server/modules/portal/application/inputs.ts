import { z } from "zod";
import { ValidationError } from "../../../platform";
import { SITES_MAX, type SiteScope } from "../domain/account";

// The bodies of the account commands (§6.2). Every schema refuses unknown fields; the rules of a
// value are the domain's. A refusal never repeats what was sent.

const id = z.string().uuid().transform((value) => value.toLowerCase());
const name = z.string().max(400);
const email = z.string().max(254);
const scope = { allSites: z.boolean(), siteIds: z.array(id).max(SITES_MAX).optional() };

export const provisionFields = z.strictObject({ clientId: id, email, contactName: name, ...scope });
export const changeFields = z.strictObject({ email: email.optional(), contactName: name.optional() });
export const scopeFields = z.strictObject(scope);
export const reactivateFields = z.strictObject({ email });

const SEND_JSON = "Send the request details as JSON.";

const SENTENCES: Readonly<Record<string, string>> = {
  clientId: "Choose a client.",
  email: "Enter a valid email address.",
  contactName: "Enter text.",
  allSites: "Say whether the account sees all the client's sites.",
  siteIds: "Choose up to 200 sites.",
  password: "Enter text.",
  token: "Enter text.",
  summary: "Enter text.",
  firstName: "Enter text.",
  roleLabel: "Enter text.",
};

export function fieldsOf<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new ValidationError(undefined, { body: [SEND_JSON] });
  }
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const details: Record<string, string[]> = {};
  for (const issue of parsed.error.issues) {
    const [field] = issue.path;
    if (typeof field === "string") details[field] = [SENTENCES[field] ?? SEND_JSON];
    else details.body = [issue.code === z.ZodIssueCode.unrecognized_keys ? "The request contains a field that is not allowed." : SEND_JSON];
  }
  throw new ValidationError(undefined, details);
}

/** `allSites` true takes no list, false needs one: neither is assumed. */
export function scopeOf(input: { readonly allSites: boolean; readonly siteIds?: readonly string[] }): SiteScope {
  if (input.allSites) {
    if (input.siteIds !== undefined) {
      throw new ValidationError(undefined, { siteIds: ["Leave the sites out when the account sees them all."] });
    }
    return { allSites: true };
  }
  if (input.siteIds === undefined) throw new ValidationError(undefined, { siteIds: [SENTENCES.siteIds] });
  return { allSites: false, siteIds: [...new Set(input.siteIds)] };
}

// The public routes' bodies, with Identity's bounds: a request waiting for a password turn holds
// only these. The rules of a password are the domain's.
const password = z.string().min(1).max(256);
const token = z.string().max(128);
// Whatever is no text reaches the domain as none, which answers with the rule's own sentence.
const newPassword = z.preprocess((value) => (typeof value === "string" ? value : ""), z.string().max(256));

export const signInFields = z.strictObject({ email, password });
export const resetRequestFields = z.strictObject({ email });
export const setPasswordFields = z.strictObject({ token, password: newPassword });

// What staff write for clients. The rules of the text are the domain's.
export const summaryFields = z.strictObject({ summary: z.string().max(8000) });
export const crewNameFields = z.strictObject({ firstName: z.string().max(400), roleLabel: z.string().max(400) });
