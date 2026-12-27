import { InvalidValueError } from "./errors";
import { hasForbiddenCharacters, isLongerThan } from "./text-rule";

const DISPLAY_NAME_MAX = 200;

export class DisplayName {
  readonly value: string;

  constructor(raw: unknown) {
    if (typeof raw !== "string") throw new InvalidValueError("displayName", "type", "Enter text.");
    const value = raw.trim();
    if (value === "") throw new InvalidValueError("displayName", "required", "Enter a value.");
    if (isLongerThan(value, DISPLAY_NAME_MAX)) {
      throw new InvalidValueError("displayName", "too_long", "This text is too long.");
    }
    if (hasForbiddenCharacters(value)) {
      throw new InvalidValueError(
        "displayName",
        "forbidden_characters",
        "This text contains characters that are not allowed.",
      );
    }
    this.value = value;
    Object.freeze(this);
  }
}
