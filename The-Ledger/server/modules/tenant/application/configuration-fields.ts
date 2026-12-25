import { InvalidValueError } from "../domain/errors";
import { Address, ContactEmail, ContactPhone, LegalName, WebsiteUrl } from "../domain/values";

// The API layer may not import the domain (import rule 6). Its schema asks here, so that each
// field rule exists once: in the value object.

const VALUE_OBJECTS = {
  legalName: LegalName,
  address: Address,
  contactEmail: ContactEmail,
  contactPhone: ContactPhone,
  website: WebsiteUrl,
} as const;

export type ConfigurationField = keyof typeof VALUE_OBJECTS;

/** The value object's fixed message if it refuses the text; it never quotes the text. */
export function configurationFieldProblem(field: ConfigurationField, value: string): string | undefined {
  try {
    new VALUE_OBJECTS[field](value);
    return undefined;
  } catch (error) {
    if (error instanceof InvalidValueError) return error.message;
    throw error;
  }
}
