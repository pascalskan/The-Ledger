import { InvalidValueError } from "./errors";

// A client's request (Phase 6a spec §3.4, §5.3): what it holds, how old it is read, and when it
// stands escalated. Nothing here is stored but the status and its stamps: routing, escalation and
// "closed after seven days" are worked out on each read.

export const REQUEST_TYPES = [
  "additional_service",
  "quality_complaint",
  "site_access",
  "document_request",
  "billing_query",
  "scheduling_change",
  "emergency",
  "general_enquiry",
] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];

export const REQUEST_STATUSES = ["open", "acknowledged", "in_progress", "resolved", "closed", "declined"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const SUBJECT_MAX = 150;
export const TEXT_MAX = 2000;
/** Per client (§4.7). */
export const REQUESTS_PER_DAY = 20;
export const OPEN_REQUESTS_MAX = 100;

const HOUR = 3_600_000;
/** A resolved request reads as closed this long after it was resolved. */
export const CLOSED_AFTER_MS = 7 * 24 * HOUR;

/** How long a request may stay open before it stands escalated (§5.3). */
export const ESCALATE_AFTER_MS: Readonly<Record<RequestType, number>> = {
  emergency: 0,
  scheduling_change: 4 * HOUR,
  additional_service: 24 * HOUR,
  quality_complaint: 48 * HOUR,
  site_access: 48 * HOUR,
  document_request: 48 * HOUR,
  billing_query: 48 * HOUR,
  general_enquiry: 48 * HOUR,
};

// A lone surrogate would be stored as another character, and the same text sent again would differ.
const LINE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]|\p{Surrogate}/u;
const LINES = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]|\p{Surrogate}/u;

/** Trimmed text of 1 to `max` characters; `lines` allows line feeds. The value is never repeated. */
export function requestText(field: string, raw: string, max: number, { lines = false } = {}): string {
  const value = (lines ? raw.replace(/\r\n?/g, "\n") : raw).trim();
  const length = [...value].length;
  if (length < 1 || length > max || (lines ? LINES : LINE).test(value)) {
    throw new InvalidValueError(field, `Enter up to ${max} characters of text.`);
  }
  return value;
}

export function statusAt(stored: RequestStatus, resolvedAt: Date | null, now: Date): RequestStatus {
  return stored === "resolved" && resolvedAt !== null && now.getTime() - resolvedAt.getTime() >= CLOSED_AFTER_MS
    ? "closed"
    : stored;
}

export function escalatedAt(
  request: { readonly status: RequestStatus; readonly type: RequestType; readonly submittedAt: Date },
  now: Date,
): boolean {
  return request.status === "open" && now.getTime() - request.submittedAt.getTime() >= ESCALATE_AFTER_MS[request.type];
}
