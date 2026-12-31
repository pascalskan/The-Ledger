import { CONTACT_NAME_MAX } from "./account";
import { textValue } from "./text";

export const contactName = (raw: unknown): string => textValue("contactName", raw, CONTACT_NAME_MAX);
