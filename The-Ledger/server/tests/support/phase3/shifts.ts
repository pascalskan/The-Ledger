/**
 * Part 3.3 as the gate calls it: rows written by the owner, the fake `shiftEnded` port, the routes and views. Spec:
 * docs/backend/phases/PHASE-3-operational.md 3.8, 3.13, 4.6, 4.9, 4.14, 6.1 to 6.4, 9.1.
 *
 * Read from the specification and not named by it: the factory takes `shiftEnded` as the object that implements the
 * port, as it takes `pendingSubmissions` (api-2.ts).
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { expect } from 'vitest';
import { AppError, type UnitOfWork } from '../../../platform/index.ts';
import type { Harness } from '../harness.ts';
import type { Gate } from '../phase2/http.ts';
import { call, type Method, type Role } from './api.ts';
import { bench, data, gate32, job, REFUSALS_32, world32, type Gate32, type World32 } from './api-2.ts';
import { auditEntries, recordedEvents, type AuditRow, type EventRow, type OperationalAppOptions, type OperationalFactoryOptions } from './part-1.ts';
import { seedAssignment, seedJob } from './part-2.ts';

// ---------------------------------------------------------------------------
// Time: the database's clock, as text, so that nothing is rounded and the gate clock plays no part
// ---------------------------------------------------------------------------

/** `secondsFromNow` of the database clock as ISO text with microseconds. */
export async function dbIso(h: Harness, secondsFromNow = 0): Promise<string> {
  const found = await h.ownerQuery<{ at: string }>(
    `SELECT to_char((clock_timestamp() + make_interval(secs => $1)) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at`,
    [secondsFromNow],
  );
  return found.rows[0]!.at;
}

/** The same to the millisecond, for a value that must survive a JavaScript `Date`. */
export const msIso = async (h: Harness, secondsFromNow = 0): Promise<string> => `${(await dbIso(h, secondsFromNow)).slice(0, 23)}Z`;

/** A column of one row as `timestamptz::text`, to compare to the microsecond. */
export async function textOf(h: Harness, table: 'shifts' | 'held_shifts', column: string, shiftId: string): Promise<string | null> {
  const found = await h.ownerQuery<{ v: string | null }>(`SELECT ${column}::text AS v FROM operational.${table} WHERE shift_id = $1`, [shiftId]);
  expect(found.rows.length, `${table} ${shiftId}`).toBe(1);
  return found.rows[0]!.v;
}

export const instant = (value: unknown): number => new Date(value as string).getTime();

// ---------------------------------------------------------------------------
// Rows written by the owner
// ---------------------------------------------------------------------------

async function insert(h: Harness, table: string, values: Record<string, unknown>): Promise<void> {
  const names = Object.keys(values).filter((n) => values[n] !== undefined);
  await h.ownerQuery(
    `INSERT INTO operational.${table} (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`,
    names.map((n) => values[n]),
  );
}

export interface Who {
  readonly companyId: string;
  readonly jobId: string;
  readonly workerId: string;
  readonly assignmentId: string;
}

export interface SeedShift extends Who {
  readonly shiftId?: string;
  /** Default -7200 and -3600 seconds from now. `null` end: in progress. */
  readonly startedAt?: string;
  readonly endedAt?: string | null;
  readonly breakMinutes?: number;
  readonly notes?: string;
  readonly deviceId?: string;
  readonly recordedBy?: string;
  /** Past receipt times, for the limits (owner only: the column is not granted to the app). */
  readonly startReceivedAt?: string;
  readonly endReceivedAt?: string;
  readonly pmClosedBy?: string;
  readonly pmCloseReason?: string;
}

/** The key, then the shift. */
export async function seedShift(h: Harness, v: SeedShift): Promise<string> {
  const shiftId = v.shiftId ?? randomUUID();
  const started = v.startedAt ?? (await msIso(h, -7200));
  const ended = v.endedAt === null ? null : (v.endedAt ?? shifted(started, 3600));
  await insert(h, 'shift_keys', { company_id: v.companyId, shift_id: shiftId });
  await insert(h, 'shifts', {
    company_id: v.companyId, shift_id: shiftId, assignment_id: v.assignmentId, job_id: v.jobId, worker_id: v.workerId,
    status: ended === null ? 'in_progress' : 'ended', started_at: started, ended_at: ended ?? undefined,
    break_minutes: v.breakMinutes, notes: v.notes, device_id: v.deviceId, offline_queued: false,
    start_received_at: v.startReceivedAt, end_received_at: ended === null ? undefined : (v.endReceivedAt ?? (await dbIso(h))),
    pm_closed: v.pmClosedBy !== undefined, pm_closed_by: v.pmClosedBy, pm_close_reason: v.pmCloseReason,
    recorded_by: v.recordedBy ?? v.workerId,
  });
  return shiftId;
}

export interface SeedHeld extends Omit<SeedShift, 'endedAt' | 'startReceivedAt' | 'endReceivedAt' | 'pmClosedBy' | 'pmCloseReason'> {
  readonly endedAt?: string;
  readonly receivedAt?: string;
  readonly entryReason?: string;
}

/** The key, then the held record. The job must be `closed` or `cancelled` (3.12). */
export async function seedHeld(h: Harness, v: SeedHeld): Promise<string> {
  const shiftId = v.shiftId ?? randomUUID();
  const recordedBy = v.recordedBy ?? v.workerId;
  const started = v.startedAt ?? (await msIso(h, -7200));
  await insert(h, 'shift_keys', { company_id: v.companyId, shift_id: shiftId });
  await insert(h, 'held_shifts', {
    company_id: v.companyId, shift_id: shiftId, assignment_id: v.assignmentId, job_id: v.jobId, worker_id: v.workerId,
    started_at: started, ended_at: v.endedAt ?? shifted(started, 3600), break_minutes: v.breakMinutes,
    notes: v.notes, device_id: v.deviceId, offline_queued: false, recorded_by: recordedBy, received_at: v.receivedAt,
    entry_reason: v.entryReason ?? (recordedBy === v.workerId ? undefined : 'Gate entry reason'),
  });
  return shiftId;
}

/** Marks a seeded record declined, or accepted with its shift, as the owner. */
export async function seedDecision(h: Harness, companyId: string, shiftId: string, status: 'accepted' | 'declined', by: string): Promise<void> {
  const decide = `UPDATE operational.held_shifts SET status = $3, decided_by = $4, decided_at = clock_timestamp(), decision_reason = 'Gate decision reason', updated_at = now()
      WHERE company_id = $1 AND shift_id = $2`;
  // One committed unit: a shift left beside a `held` record is refused at commit (3.12).
  await h.pools.owner.withClient(async (client) => {
    await client.query('BEGIN');
    try {
      if (status === 'accepted') {
        await client.query(
          `INSERT INTO operational.shifts (company_id, shift_id, assignment_id, job_id, worker_id, status, started_at, ended_at, break_minutes,
         notes, device_id, offline_queued, end_received_at, pm_closed, pm_closed_by, pm_close_reason, recorded_by)
       SELECT company_id, shift_id, assignment_id, job_id, worker_id, 'ended', started_at, ended_at, break_minutes, notes, device_id,
         offline_queued, received_at, recorded_by <> worker_id, CASE WHEN recorded_by <> worker_id THEN recorded_by END,
         entry_reason, recorded_by
         FROM operational.held_shifts WHERE company_id = $1 AND shift_id = $2`,
          [companyId, shiftId],
        );
      }
      await client.query(decide, [companyId, shiftId, status, by]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  });
}

/** A base or special rate set at a past moment (only the owner can write `set_at`). */
export async function rateAt(h: Harness, companyId: string, workerId: string, setBy: string, rate: string | null, setAt: string, jobId?: string): Promise<void> {
  if (jobId === undefined) {
    await insert(h, 'worker_rates', { company_id: companyId, rate_id: randomUUID(), worker_id: workerId, rate, rate_currency: 'GBP', set_by: setBy, set_at: setAt });
  } else {
    await insert(h, 'job_worker_rates', {
      company_id: companyId, job_rate_id: randomUUID(), job_id: jobId, worker_id: workerId, rate: rate ?? undefined, rate_currency: 'GBP', set_by: setBy, set_at: setAt,
    });
  }
}

// ---------------------------------------------------------------------------
// The Review Centre's `shiftEnded`, faked (4.9)
// ---------------------------------------------------------------------------

export interface ShiftEndedCall {
  /** The argument exactly as given. */
  readonly input: Record<string, any>;
  /** The row as readable inside the unit when the port was called (4.9: written first). */
  readonly seen: Record<string, unknown> | undefined;
  /** The status of the held record of that id as the port could read it, if there is one. */
  readonly held: string | undefined;
}

export interface Ender {
  readonly port: { onShiftEnded(uow: UnitOfWork, input: Record<string, any>): Promise<string | null> };
  readonly calls: ShiftEndedCall[];
  /** Thrown by the next and later calls while set. */
  failure: Error | undefined;
  /** While set, the port answers `null`, as one with no timesheet does. */
  nothing: boolean;
  /** Runs after the call is recorded: a latch test holds the unit here. */
  before: ((shiftId: string) => Promise<void>) | undefined;
  /** The timesheet ids answered, in order. */
  readonly made: string[];
}

export const portRefusal = (code: string, status: number, details?: Record<string, unknown>): AppError =>
  new AppError(code, status, 'Gate refusal', details);

export function fakeShiftEnded(): Ender {
  const ender: Ender = {
    calls: [],
    failure: undefined,
    nothing: false,
    before: undefined,
    made: [],
    port: {
      async onShiftEnded(uow, input) {
        const found = await uow.tx.execute(
          sql`SELECT status, ended_at::text AS ended_at, pm_closed FROM operational.shifts
               WHERE company_id = ${uow.context.companyId} AND shift_id = ${input.shiftId}`,
        );
        const record = await uow.tx.execute(
          sql`SELECT status FROM operational.held_shifts WHERE company_id = ${uow.context.companyId} AND shift_id = ${input.shiftId}`,
        );
        const held = (record.rows[0] as { status: string } | undefined)?.status;
        ender.calls.push({ input, held, seen: found.rows[0] as Record<string, unknown> | undefined });
        await ender.before?.(input.shiftId);
        if (ender.failure) throw ender.failure;
        if (ender.nothing) return null;
        const id = randomUUID();
        ender.made.push(id);
        return id;
      },
    },
  };
  return ender;
}

/** The fields of the port's argument (4.9), all of them and no other. */
export const PORT_FIELDS = [
  'shiftId', 'jobId', 'assignmentId', 'assignedAt', 'workerId', 'startedAt', 'endedAt', 'breakMinutes', 'notes', 'deviceId', 'offlineQueued',
  'startReceivedAt', 'endReceivedAt', 'pmClosed', 'pmClosedBy', 'pmCloseReason', 'recordedBy', 'removedAt', 'rate', 'rateCurrency',
  'rateSource', 'rateSetBy', 'lateAcceptance',
] as const;

// ---------------------------------------------------------------------------
// The app and the world of part 3.3
// ---------------------------------------------------------------------------

export interface Gate33 extends Gate32 {
  readonly ender: Ender;
}

/** The real modules with both fakes. */
export async function gate33(
  h: Harness,
  options: Omit<OperationalAppOptions, 'operational'> & { operational?: OperationalFactoryOptions } = {},
): Promise<Gate33> {
  const ender = fakeShiftEnded();
  const { operational, ...rest } = options;
  const gate = await gate32(h, { ...rest, operational: { shiftEnded: ender.port, ...operational } });
  return Object.assign(gate, { ender });
}

export const bench33 = (make: (h: Harness) => Promise<Gate33> = (h) => gate33(h)) => {
  const rows = bench(make);
  return {
    ...rows,
    gate: rows.gate as () => Promise<Gate33>,
    async fresh(): Promise<{ h: Harness; g: Gate33; w: World32 }> {
      const made = await rows.fresh();
      return made as { h: Harness; g: Gate33; w: World32 };
    },
    async open(): Promise<{ h: Harness; g: Gate33; w: World32 }> {
      return (await rows.open()) as { h: Harness; g: Gate33; w: World32 };
    },
  };
};

/** `n` records of one kind, received `age` seconds ago, or at the instant `age` when it is text, typed by `by` (default the worker). */
export async function many(h: Harness, kind: 'shifts' | 'held_shifts', at: Who, n: number, age: number | string, by: string = at.workerId): Promise<string[]> {
  const ids = Array.from({ length: n }, () => randomUUID());
  await h.ownerQuery('INSERT INTO operational.shift_keys (company_id, shift_id) SELECT $1, x FROM unnest($2::uuid[]) AS x', [at.companyId, ids]);
  const common = [at.companyId, ids, at.assignmentId, at.jobId, at.workerId, by, age];
  const received = typeof age === 'string' ? '$7::timestamptz' : 'clock_timestamp() - make_interval(secs => $7)';
  if (kind === 'shifts') {
    await h.ownerQuery(
      `INSERT INTO operational.shifts (company_id, shift_id, assignment_id, job_id, worker_id, status, started_at, ended_at, offline_queued,
         start_received_at, end_received_at, recorded_by)
       SELECT $1, x, $3, $4, $5, 'ended', ${received} - interval '1 hour', ${received}, false, ${received}, ${received}, $6 FROM unnest($2::uuid[]) AS x`,
      common,
    );
  } else {
    await h.ownerQuery(
      `INSERT INTO operational.held_shifts (company_id, shift_id, assignment_id, job_id, worker_id, started_at, ended_at, offline_queued,
         received_at, recorded_by, entry_reason)
       SELECT $1, x, $3, $4, $5, ${received} - interval '1 hour', ${received}, false, ${received}, $6, CASE WHEN $6::uuid <> $5::uuid THEN 'gate' END
         FROM unnest($2::uuid[]) AS x`,
      common,
    );
  }
  return ids;
}

/** A job of the seeded site, `active` unless said, with these workers assigned. */
export async function jobFor(h: Harness, w: World32, values: Parameters<typeof job>[2] = {}) {
  return job(h, w, { status: 'active', workers: [w.worker1.userId], ...values });
}

export const who = (w: World32, made: { jobId: string; assignments: string[] }, workerId = w.worker1.userId): Who => ({
  companyId: w.companyId, jobId: made.jobId, workerId, assignmentId: made.assignments[0]!,
});

// ---------------------------------------------------------------------------
// Bodies
// ---------------------------------------------------------------------------

export const startBody = async (h: Harness, jobId: string, more: Record<string, unknown> = {}) => ({
  shiftId: randomUUID(), jobId, startedAt: await msIso(h, -60), offlineQueued: false, ...more,
});
/** Two hours ago to one hour ago: exactly 3600 seconds, so that nothing is rounded up to another second. */
export const hourAgo = async (h: Harness): Promise<{ startedAt: string; endedAt: string }> => {
  const startedAt = await msIso(h, -7200);
  return { startedAt, endedAt: shifted(startedAt, 3600) };
};
export const completedBody = async (h: Harness, jobId: string, more: Record<string, unknown> = {}) => ({
  shiftId: randomUUID(), jobId, ...(await hourAgo(h)), breakMinutes: 0, offlineQueued: false, ...more,
});
export const endBody = async (h: Harness, more: Record<string, unknown> = {}) => ({
  endedAt: await msIso(h, -30), breakMinutes: 0, offlineQueued: false, ...more,
});
export const handBody = async (h: Harness, workerId: string, more: Record<string, unknown> = {}) => ({
  shiftId: randomUUID(), workerId, ...(await hourAgo(h)), breakMinutes: 0, reason: 'Gate hand reason', ...more,
});

export const worker = {
  start: (g: Gate, token: string, body: unknown) => call(g, 'post', '/workers/me/shifts', token, body),
  end: (g: Gate, token: string, shiftId: string, body: unknown) => call(g, 'post', `/workers/me/shifts/${shiftId}/end`, token, body),
  list: (g: Gate, token: string, query = '') => call(g, 'get', `/workers/me/shifts${query}`, token),
};
export const hand = (g: Gate, token: string, jobId: string, body: unknown) => call(g, 'post', `/jobs/${jobId}/shifts`, token, body);
export const close = (g: Gate, token: string, jobId: string, shiftId: string, body: unknown) =>
  call(g, 'post', `/jobs/${jobId}/shifts/${shiftId}/close`, token, body);
export const decide = (g: Gate, token: string, shiftId: string, verb: 'accept' | 'decline', body: unknown = { reason: 'Gate decision reason' }) =>
  call(g, 'post', `/held-hours/${shiftId}/${verb}`, token, body);

// ---------------------------------------------------------------------------
// Refusals (6.4) and views (6.3)
// ---------------------------------------------------------------------------

export const REFUSALS_33 = {
  ...REFUSALS_32,
  SHIFT_KEY_REUSED: 409,
  SHIFT_ALREADY_OPEN: 409,
  SHIFT_ALREADY_ENDED: 409,
  SHIFT_IN_PROGRESS: 422,
  TIME_IN_FUTURE: 422,
  INVALID_INTERVAL: 422,
  ALREADY_DECIDED: 409,
  APPROVAL_UNAVAILABLE: 503,
  SHIFT_LIMIT: 429,
  OVERLAP_NOT_CONFIRMED: 409,
  OWN_SUBMISSION: 403,
} as const;

/** The keys of `details` where 6.4 gives a refusal of part 3.3 any; every other refusal carries none. */
const DETAILS_33: Partial<Record<keyof typeof REFUSALS_33, string>> = {
  SHIFT_LIMIT: 'retryAfterSeconds',
  OVERLAP_NOT_CONFIRMED: 'records',
  SCHEDULING_CONFLICT: 'clashes',
  UNRESOLVED_LOSSES: 'losses',
  ISSUE_UNACKNOWLEDGED: 'issueIds',
  REQUEST_BLOCKED: 'blocker',
};

/** Exact status, code and `details`: none unless 6.4 gives them (returned for those codes). */
export function refused33(res: { status: number; body: any }, code: keyof typeof REFUSALS_33, label = ''): any {
  expect([label, res.status, res.body?.error?.code]).toEqual([label, REFUSALS_33[code], code]);
  expect(res.body.data).toBeUndefined();
  // A 400 names its fields, which each row asserts where it matters.
  if (code !== 'VALIDATION_ERROR') {
    const key = DETAILS_33[code];
    expect([label, code, Object.keys(res.body.error.details ?? {})]).toEqual([label, code, key === undefined ? [] : [key]]);
  }
  return res.body.error.details;
}

const words = (list: string): string[] => list.split(' ');
const HELD = 'shiftId jobId assignmentId worker status startedAt endedAt breakMinutes notes deviceId offlineQueued receivedAt recordedBy entryReason decidedBy decidedAt';

export const VIEWS_33 = {
  shift: words(
    'shiftId jobId assignmentId assignedAt worker status startedAt endedAt breakMinutes notes deviceId offlineQueued startReceivedAt endReceivedAt pmClosed pmClosedBy pmCloseReason recordedBy',
  ),
  held: words(HELD),
  heldDetail: words(
    `${HELD} decisionReason jobStatus completedAt closedAt cancelledAt assignedAt removedAt startsBeforeAssignment endsAfterRemoval endsAfterCompletion rate rateCurrency rateSource value overlaps overlapsTruncated`,
  ),
  overlap: words('shiftId jobId startedAt endedAt recordedBy status'),
  workerShift: words('shiftId jobId status startedAt endedAt breakMinutes notes pmClosed offlineQueued startReceivedAt late lateDecisionReason'),
} as const;

export function keys33(value: unknown, view: keyof typeof VIEWS_33): void {
  expect([view, Object.keys(value as object).sort()]).toEqual([view, [...VIEWS_33[view]].sort()]);
}

export interface Route33 {
  readonly path: string;
  readonly method: Method;
  readonly roles: readonly Role[];
}

/** The ten routes of 6.1 and 6.2 that part 3.3 adds. */
export const ROUTES_33: readonly Route33[] = [
  { method: 'get', path: '/jobs/:jobId/shifts', roles: ['ceo', 'pm'] },
  { method: 'post', path: '/jobs/:jobId/shifts', roles: ['ceo', 'pm'] },
  { method: 'post', path: '/jobs/:jobId/shifts/:shiftId/close', roles: ['ceo', 'pm'] },
  { method: 'get', path: '/held-hours', roles: ['ceo', 'pm'] },
  { method: 'get', path: '/held-hours/:shiftId', roles: ['ceo', 'pm'] },
  { method: 'post', path: '/held-hours/:shiftId/accept', roles: ['ceo'] },
  { method: 'post', path: '/held-hours/:shiftId/decline', roles: ['ceo'] },
  { method: 'get', path: '/workers/me/shifts', roles: ['worker'] },
  { method: 'post', path: '/workers/me/shifts', roles: ['worker'] },
  { method: 'post', path: '/workers/me/shifts/:shiftId/end', roles: ['worker'] },
];

// ---------------------------------------------------------------------------
// What a command left: the audit entries and events written since a mark
// ---------------------------------------------------------------------------

export interface Trail {
  /** In the order written. */
  audit(): Promise<AuditRow[]>;
  /** Sorted by type: events of one unit share a time. */
  events(): Promise<EventRow[]>;
}

export async function mark(h: Harness, companyId: string): Promise<Trail> {
  const before = [(await auditEntries(h, companyId)).length, (await recordedEvents(h, companyId)).length] as const;
  return {
    audit: async () => (await auditEntries(h, companyId)).slice(before[0]),
    events: async () => (await recordedEvents(h, companyId)).slice(before[1]).sort((x, y) => x.event_type.localeCompare(y.event_type)),
  };
}

export const typesOf = async (t: Trail): Promise<{ audit: string[]; events: string[] }> => ({
  audit: (await t.audit()).map((e) => e.entry_type).sort(),
  events: (await t.events()).map((e) => e.event_type),
});

/** The stored row, as the owner reads it. */
export async function stored(h: Harness, table: 'shifts' | 'held_shifts', companyId: string, shiftId: string): Promise<Record<string, any> | undefined> {
  return (await h.ownerQuery<Record<string, any>>(`SELECT * FROM operational.${table} WHERE company_id = $1 AND shift_id = $2`, [companyId, shiftId])).rows[0];
}

export async function jobRow(h: Harness, jobId: string): Promise<string> {
  return (await h.ownerQuery<{ row: string }>('SELECT t::text AS row FROM operational.jobs t WHERE job_id = $1', [jobId])).rows[0]!.row;
}

/** Gives a CEO or PM a worker profile and a base rate, as a worker who was promoted keeps them. */
export async function profile(h: Harness, companyId: string, userId: string, by: string, rate = '18.00'): Promise<void> {
  await h.ownerQuery(`INSERT INTO operational.worker_profiles (company_id, user_id, classification, created_by) VALUES ($1, $2, 'employee', $3)`, [companyId, userId, by]);
  await insert(h, 'worker_rates', { company_id: companyId, rate_id: randomUUID(), worker_id: userId, rate, rate_currency: 'GBP', set_by: by });
}

/** A `closed` (or `cancelled`) job of the world, with its `who` for worker1. */
export function finished(w: World32, status: 'closed' | 'cancelled' = 'closed'): Who {
  return { companyId: w.companyId, jobId: w.jobs[status], workerId: w.worker1.userId, assignmentId: w.assignments[status] };
}

/** `iso` moved by some seconds, keeping what `Date` can carry. */
export const shifted = (iso: string, seconds: number): string => new Date(instant(iso) + seconds * 1000).toISOString();

export { data, job, seedAssignment, seedJob, world32 };
