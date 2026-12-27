import { InvalidValueError } from "./errors";
import { hasForbiddenCharacters, isLongerThan } from "./text-rule";

// What the system operator types about themselves and about why (§5.8). Both are kept in the
// audit trail for good.

const OPERATOR_MAX = 100;
const REASON_MAX = 500;

/** Phase 1's text rule: trim, then check the trimmed value. */
function cleanText(field: string, raw: unknown, max: number): string {
  if (typeof raw !== "string") throw new InvalidValueError(field, "type", "Enter text.");
  const value = raw.trim();
  if (value === "") throw new InvalidValueError(field, "required", "Enter a value.");
  if (isLongerThan(value, max)) throw new InvalidValueError(field, "too_long", "This text is too long.");
  if (hasForbiddenCharacters(value)) throw refused(field);
  return value;
}

const refused = (field: string): InvalidValueError =>
  new InvalidValueError(field, "forbidden_characters", "This text contains characters that are not allowed.");

export const operatorName = (raw: unknown): string => cleanText("operator", raw, OPERATOR_MAX);

/** Phase 1's rule for a reason, which also refuses `@`: a reason must not hold an address. */
export function operatorReason(raw: unknown): string {
  const reason = cleanText("reason", raw, REASON_MAX);
  if (reason.includes("@")) throw refused("reason");
  return reason;
}
