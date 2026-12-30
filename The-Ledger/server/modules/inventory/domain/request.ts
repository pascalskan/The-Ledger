import { RefusedError } from "./errors";
import { cleanText, parseCode } from "./text-rule";

// What a manager asks the CEO for (§3.14, §4.17): the states and the decision rule.

export const REQUEST_STATUSES = ["pending", "approved", "declined", "withdrawn"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export type Decision = Exclude<RequestStatus, "pending">;

export const parseRequestStatus = (raw: unknown): RequestStatus => parseCode("status", raw, REQUEST_STATUSES);

/** Those waiting are a queue, the oldest first; every other list of requests is newest first (§3.12). */
export const isQueue = (status: RequestStatus | undefined): boolean => status === "pending";
export const decisionNote = (raw: unknown) => cleanText("note", raw, { max: 1000, multiline: true });

/**
 * The same decision by the same person answers with the row, before any other check; any other
 * decision on a decided request is refused (§4.14, §4.17). Who may decide is the access policy's, asked
 * before; whether the person may see the request is the read's.
 */
export function planDecision(
  actorId: string,
  decision: Decision,
  facts: { readonly status: RequestStatus; readonly decidedBy: string | null },
): { readonly changed: boolean } {
  if (facts.status === decision && facts.decidedBy === actorId) return { changed: false };
  if (facts.status !== "pending") throw new RefusedError("REQUEST_NOT_PENDING");
  return { changed: true };
}

export interface WriteOffAsked {
  readonly requestedBy: string;
  readonly itemId: string;
  readonly locationId: string;
  readonly quantity: string;
  readonly reason: string;
}

/** A repeated ask: the same person and the same values (§4.14). */
export function requireSameAsk(found: WriteOffAsked, sent: WriteOffAsked): void {
  const same =
    found.requestedBy === sent.requestedBy &&
    found.itemId === sent.itemId &&
    found.locationId === sent.locationId &&
    found.quantity === sent.quantity &&
    found.reason === sent.reason;
  if (!same) throw new RefusedError("ID_IN_USE");
}
