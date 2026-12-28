import { cleanLines } from "./text-rule";

// The reasons a reviewer writes: 10 to 1,000 characters after trimming (§3.7, §3.8).

export class RejectionReason {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanLines("reason", raw, 10, 1000);
    Object.freeze(this);
  }
}

/** Why the CEO closed an issue as invalid or duplicate. */
export class CloseReason {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanLines("reason", raw, 10, 1000);
    Object.freeze(this);
  }
}
