import { cleanText, parseCode } from "./text-rule";

// Worker and PM profile values (§3.4, WORKER_CLASSIFICATION_DOMAIN). There is no subcontractor.

export const CLASSIFICATIONS = ["employee", "contractor"] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];

export const parseClassification = (raw: unknown): Classification =>
  parseCode("classification", raw, CLASSIFICATIONS);

/** A free label on a profile. It authorises nothing (D-02). */
export class ProfileLabel {
  readonly value: string;
  constructor(raw: unknown) {
    this.value = cleanText("profileLabel", raw, { max: 50 });
    Object.freeze(this);
  }
}
