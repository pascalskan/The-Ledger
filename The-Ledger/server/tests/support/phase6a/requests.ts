/**
 * Client requests written by the owner, until the portal's own route is mounted: `seedRequest` is the one place to
 * change then. A past time is inserted, never updated.
 */
import { randomUUID } from 'node:crypto';
import type { Harness } from '../harness.ts';
import { marker } from '../ids.ts';
import { forbidInLogs } from '../log-capture.ts';

export const REQUEST_TYPES = [
  'additional_service', 'quality_complaint', 'site_access', 'document_request', 'billing_query', 'scheduling_change', 'emergency', 'general_enquiry',
] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];
export type StoredStatus = 'open' | 'acknowledged' | 'in_progress' | 'resolved' | 'closed' | 'declined';

export interface SeedRequest {
  readonly companyId: string;
  readonly clientId: string;
  readonly accountId: string;
  /** Who is stamped on the steps the status implies. */
  readonly by: string;
  readonly type?: RequestType;
  readonly siteId?: string | null;
  readonly jobId?: string | null;
  readonly status?: StoredStatus;
  readonly submittedSecondsAgo?: number;
  /** For `resolved` and `closed`. */
  readonly resolvedSecondsAgo?: number;
}

export interface SeededRequest {
  readonly requestId: string;
  readonly subject: string;
  readonly details: string;
  readonly note: string;
  readonly reason: string;
}

export async function seedRequest(h: Harness, options: SeedRequest): Promise<SeededRequest> {
  const requestId = randomUUID();
  const made = { requestId, subject: marker('subject'), details: marker('details'), note: marker('note'), reason: marker('reason') };
  forbidInLogs(made.subject, made.details, made.note, made.reason);
  const status = options.status ?? 'open';
  const resolved = status === 'resolved' || status === 'closed';
  const answered = resolved || status === 'acknowledged' || status === 'in_progress';
  const resolvedAgo = options.resolvedSecondsAgo ?? 60;
  const submittedAgo = options.submittedSecondsAgo ?? (resolved ? resolvedAgo + 60 : 60);
  // The database takes a request only `open` and untouched, and then one step at a time.
  await h.ownerQuery(
    `INSERT INTO portal.client_requests (request_id, company_id, request_key, client_id, account_id, type, subject, details, site_id, job_id, submitted_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, clock_timestamp() - make_interval(secs => $11))`,
    [
      requestId, options.companyId, randomUUID(), options.clientId, options.accountId, options.type ?? 'general_enquiry', made.subject, made.details,
      options.siteId ?? null, options.jobId ?? null, submittedAgo,
    ],
  );
  const step = (set: string, ...values: unknown[]) =>
    h.ownerQuery(`UPDATE portal.client_requests SET ${set} WHERE request_id = $1`, [requestId, ...values]);
  if (answered) await step(`status = 'acknowledged', acknowledged_by = $2, acknowledged_at = clock_timestamp()`, options.by);
  if (status === 'in_progress') await step(`status = 'in_progress', started_by = $2, started_at = clock_timestamp()`, options.by);
  if (resolved) {
    await step(
      `status = 'resolved', resolved_by = $2, resolved_at = clock_timestamp() - make_interval(secs => $3), resolution_note = $4`,
      options.by, resolvedAgo, made.note,
    );
  }
  if (status === 'closed') await step(`status = 'closed', closed_by = $2, closed_at = clock_timestamp()`, options.by);
  if (status === 'declined') await step(`status = 'declined', declined_by = $2, declined_at = clock_timestamp(), decline_reason = $3`, options.by, made.reason);
  return made;
}

export const requestRow = async (h: Harness, requestId: string): Promise<string> =>
  (await h.ownerQuery<{ row: string }>('SELECT r::text AS row FROM portal.client_requests r WHERE request_id = $1', [requestId])).rows[0]!.row;
