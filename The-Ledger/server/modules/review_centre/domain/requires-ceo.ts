import type { SubmissionType } from "./codes";
import { NotDecidedError } from "./errors";
import type { Money } from "./money";

// `requires_ceo`, computed once at intake and never changed (§4.3).

/** £500.00 is a PM's; a penny more is the CEO's. */
const PM_LIMIT_PENCE = 50_000n;

export type CeoFacts =
  | { readonly type: Exclude<SubmissionType, "expense"> }
  | {
      readonly type: "expense";
      readonly amount: Money;
      readonly billable: boolean;
      /** The rejected expense this one corrects required the CEO (OQ4-10). */
      readonly correctsCeoOnly: boolean;
    };

export function requiresCeo(facts: CeoFacts): boolean {
  if (facts.type !== "expense") return false;
  // Who decides another currency awaits the owner, OQ4-11: neither answer is given.
  if (facts.amount.currency !== "GBP") throw new NotDecidedError("OQ4-11");
  return facts.billable || facts.correctsCeoOnly || facts.amount.minor > PM_LIMIT_PENCE;
}
