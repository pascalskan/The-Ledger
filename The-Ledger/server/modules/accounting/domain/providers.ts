import type { Operation } from "./values";

// The providers and what an adapter is (Phase 6 specification §4.2). Types and names only: an adapter is
// written by the job that needs one.

export const PROVIDERS = ["quickbooks", "xero", "freshbooks", "zoho", "simulated"] as const;
export type Provider = (typeof PROVIDERS)[number];

export type Availability = "not_available" | "available";

/** How long `send` may take; past it the outcome is unknown. */
export const SEND_TIMEOUT_MS = 30_000;

/** What is sent: the current values as Financial answered them. Money is decimal text. */
export interface SendPayload {
  readonly jobId: string;
  readonly amount: string;
  readonly currency: string;
  readonly entryDate: string;
  readonly category: string;
}

/** A thrown error or a timeout is `unknown`. */
export type SendResult =
  | { readonly outcome: "accepted"; readonly externalId: string | null }
  | { readonly outcome: "refused"; readonly code: string }
  | { readonly outcome: "not_reached" }
  | { readonly outcome: "unknown" };

export interface AccountingAdapter {
  readonly provider: Provider;
  readonly availability: Availability;
  readonly canUpdate: boolean;
  readonly canVoid: boolean;
  /** `reference` names the record for ever; `sendKey` names this one send. */
  send(
    operation: Operation,
    reference: string,
    sendKey: string,
    payload: SendPayload,
    externalId: string | null,
  ): Promise<SendResult>;
}
