import type { SubmissionType } from "./codes";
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
      /** A direct cost is the CEO's whatever it is (§4.5a). */
      readonly isDirect: boolean;
      /** The rejected expense this one corrects or re-enters required the CEO (OQ4-10, D-36). */
      readonly predecessorRequiredCeo: boolean;
    };

export function requiresCeo(facts: CeoFacts): boolean {
  if (facts.type !== "expense") return false;
  // The limit is in pounds, so another currency is the CEO's whatever the amount (D-37).
  return (
    facts.isDirect ||
    facts.billable ||
    facts.predecessorRequiredCeo ||
    facts.amount.currency !== "GBP" ||
    facts.amount.minor > PM_LIMIT_PENCE
  );
}
