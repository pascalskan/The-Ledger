import { InvalidValueError } from "./errors";

/**
 * Worked time in whole seconds (§3.3). There is no maximum: a failing shift end would leave the
 * worker's hours stuck on the phone. The cap on a correction belongs to the correction command.
 */
export class WorkedTime {
  readonly seconds: number;

  constructor(raw: unknown) {
    if (typeof raw !== "number" || !Number.isSafeInteger(raw)) {
      throw new InvalidValueError("workedSeconds", "type", "Enter a whole number of seconds.");
    }
    if (raw < 1) {
      throw new InvalidValueError("workedSeconds", "out_of_range", "Worked time must be at least one second.");
    }
    this.seconds = raw;
    Object.freeze(this);
  }
}
