import { z } from "zod";
import { ValidationError } from "../../../platform";
import { InvalidValueError, type FieldName } from "../domain/errors";
import { parseUserId } from "../domain/ids";
import { UNFINISHED_KINDS, type UnfinishedItem, type UnfinishedKind } from "../domain/job";
import { parseCode } from "../domain/text-rule";

// The bodies and queries of part 3.1 (§6.1): strict, so an unknown key is refused. Only the shape is
// checked here; the rules of a value are the domain's. In a change, a field left out is kept and
// `null` clears it; a required field takes no `null`.

const text = z.string();
const optionalText = text.nullish();
const whole = z.number().nullish();

export const createClientBody = z.strictObject({
  clientId: text,
  name: text,
  email: optionalText,
  phone: optionalText,
  billingAddress: optionalText,
  paymentTermsDays: whole,
});

export const updateClientBody = z.strictObject({
  name: text.optional(),
  email: optionalText,
  phone: optionalText,
  billingAddress: optionalText,
  paymentTermsDays: whole,
});

export const statusBody = z.strictObject({ status: text });

const address = z.strictObject({ street: text, city: text, postcode: text, country: text });

export const createSiteBody = z.strictObject({
  siteId: text,
  clientId: text,
  name: text,
  address,
  siteType: text,
  assignedPmId: optionalText,
  accessNotes: optionalText,
  latitude: whole,
  longitude: whole,
});

/** Latitude and longitude are sent together (§6). */
export const updateSiteBody = z
  .strictObject({
    name: text.optional(),
    address: address.optional(),
    siteType: text.optional(),
    accessNotes: optionalText,
    latitude: whole,
    longitude: whole,
  })
  .refine((body) => (body.latitude === undefined) === (body.longitude === undefined), {
    path: ["latitude"],
    message: "together",
  });

export const sitePmBody = z.strictObject({ assignedPmId: text.nullable() });

export const createContactBody = z.strictObject({
  contactId: text,
  kind: text,
  name: text,
  role: optionalText,
  phone: optionalText,
  email: optionalText,
});

export const updateContactBody = z.strictObject({
  kind: text.optional(),
  name: text.optional(),
  role: optionalText,
  phone: optionalText,
  email: optionalText,
});

export const createWorkerBody = z.strictObject({
  userId: text,
  classification: text,
  rate: text,
  profileLabel: optionalText,
});
export const classificationBody = z.strictObject({ classification: text });
export const rateBody = z.strictObject({ rate: text });
export const workerLabelBody = z.strictObject({ profileLabel: text.nullable().optional() });
export const pmLabelBody = z.strictObject({ profileLabel: text.nullable() });

const paging = { limit: z.unknown(), cursor: z.unknown() };

export const clientListQuery = z.strictObject({ ...paging, status: text.optional() });
export const siteListQuery = z.strictObject({
  ...paging,
  clientId: text.optional(),
  status: text.optional(),
  assignedPmId: text.optional(),
  managerUnavailable: z.enum(["true", "false"]).optional(),
});
export const pageQuery = z.strictObject(paging);

/** The most items of a list of what the user was shown (§4.5). */
export const SENT_LIST_MAX = 5000;
/** The fields one `400` names, at most. */
const NAMED_MAX = 50;

/** A list of what was shown: its length is checked before any item is looked at. */
export const sentList = <T extends z.ZodTypeAny>(item: T) =>
  z.array(z.unknown()).max(SENT_LIST_MAX).pipe(z.array(item));

/** Ids a caller names as shown to them, as UUIDs, at most `SENT_LIST_MAX`. */
export function parseSentIds(field: FieldName, raw: readonly unknown[]): string[] {
  if (raw.length > SENT_LIST_MAX) {
    throw new InvalidValueError(field, "too_long", `Name at most ${SENT_LIST_MAX} items.`);
  }
  return raw.map((id) => parseUserId(field, id) as string);
}

/** The loss ids a caller has acknowledged. */
export const parseLossIds = (raw: readonly unknown[]): string[] => parseSentIds("acknowledgedLosses", raw);

/** What the CEO confirmed at closing: at most `SENT_LIST_MAX`, each a known kind and a UUID, and nothing else kept. */
export function parseUnfinishedItems(raw: readonly unknown[]): UnfinishedItem[] {
  if (raw.length > SENT_LIST_MAX) {
    throw new InvalidValueError("acknowledged", "too_long", `Name at most ${SENT_LIST_MAX} items.`);
  }
  return raw.map((item) => {
    const named = (item ?? {}) as { readonly kind?: unknown; readonly id?: unknown };
    return {
      kind: parseCode<UnfinishedKind>("acknowledged", named.kind, UNFINISHED_KINDS),
      id: parseUserId("acknowledged", named.id) as string,
    };
  });
}

/** A copy that holds nothing else, or `400`. Only a field of the schema is named; no value is echoed. */
export function fieldsOf<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const details: Record<string, string[]> = {};
  for (const issue of parsed.error.issues) {
    if (Object.keys(details).length === NAMED_MAX) break;
    const field = issue.path.join(".");
    if (issue.code === z.ZodIssueCode.unrecognized_keys) {
      details.body = ["The request contains a field that is not allowed."];
    } else if (field === "") details.body = ["Send the request details as JSON."];
    else details[field] = ["This field is missing or not valid."];
  }
  throw new ValidationError(undefined, details);
}
