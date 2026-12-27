import { z } from "zod";
import { ValidationError } from "../../../platform";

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

/** A copy that holds nothing else, or `400`. Only a field of the schema is named; no value is echoed. */
export function fieldsOf<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const details: Record<string, string[]> = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path.join(".");
    if (issue.code === z.ZodIssueCode.unrecognized_keys) {
      details.body = ["The request contains a field that is not allowed."];
    } else if (field === "") details.body = ["Send the request details as JSON."];
    else details[field] = ["This field is missing or not valid."];
  }
  throw new ValidationError(undefined, details);
}
