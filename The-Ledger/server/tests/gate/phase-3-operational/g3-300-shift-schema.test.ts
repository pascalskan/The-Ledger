/**
 * The schema, grants and database rules of part 3.3: G3-01 to 05, 07, 29 (the index), 92, 102 and 163. Spec:
 * docs/backend/phases/PHASE-3-operational.md 3.8, 3.10, 3.12, 3.13, 9.2, 9.12. Every trigger or constraint refusal has
 * a twin that differs in one fact and succeeds; a missing grant and a trigger both answer 42501, so a trigger row
 * touches only granted columns as the app and is repeated as the owner.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { asOwner, asRole, type Outcome } from '../../support/phase1/db-outcome.ts';
import { job, type World32 } from '../../support/phase3/api-2.ts';
import { seedOperational } from '../../support/phase3/part-1.ts';
import { SCHEMA_33 } from '../../support/phase3/schema-3.ts';
import { msIso, seedDecision, seedHeld, seedShift, textOf, who, type Who } from '../../support/phase3/shifts.ts';
import { seedUser } from '../../support/users.ts';

type Table = keyof typeof SCHEMA_33;
const TABLES = Object.keys(SCHEMA_33) as Table[];
type Values = Record<string, unknown>;

let h: Harness;

interface Scene {
  readonly w: World32;
  /** An `active` job with worker1 and no shift: a new shift may be inserted here. */
  readonly open: Who;
  /** A second `active` job of the same worker. */
  readonly other: Who;
  readonly closed: Who;
  readonly cancelled: Who;
  /** A second worker on `closed`. */
  readonly closed2: Who;
  /** The second worker on an `active` job, with no shift. */
  readonly free: Who;
  readonly ids: { readonly ended: string; readonly inProgress: string; readonly held: string };
}
let a: Scene;
let b: Scene;

async function scene(): Promise<Scene> {
  const w = (await seedOperational(h)) as unknown as World32;
  const { userId: second } = await seedUser(h, { companyId: w.companyId, role: 'worker' });
  await h.ownerQuery(
    `INSERT INTO operational.worker_profiles (company_id, user_id, classification, created_by) VALUES ($1, $2, 'employee', $3)`,
    [w.companyId, second, w.ceo.userId],
  );
  const active = async () => who(w, await job(h, w, { status: 'active', workers: [w.worker1.userId] }));
  const open = await active();
  const other = await active();
  // The second worker on an open job: they have no shift in progress.
  const theirs = await job(h, w, { status: 'active', workers: [second] });
  const free = { ...who(w, theirs), workerId: second };
  const finished = async (status: 'closed' | 'cancelled') => {
    const made = await job(h, w, { status, workers: [w.worker1.userId, second] });
    return [who(w, made), { ...who(w, made), workerId: second, assignmentId: made.assignments[1]! }] as const;
  };
  const [closed, closed2] = await finished('closed');
  const [cancelled] = await finished('cancelled');
  const elsewhere = await active();
  const ended = await seedShift(h, open);
  const inProgress = await seedShift(h, { ...elsewhere, endedAt: null });
  const held = await seedHeld(h, closed);
  return { w, open, other, free, closed, cancelled, closed2, ids: { ended, inProgress, held } };
}

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  a = await scene();
  b = await scene();
});
afterAll(async () => {
  await h?.close();
});

const statement = (table: string, values: Values): [string, unknown[]] => [
  `INSERT INTO operational.${table} (${Object.keys(values).join(', ')}) VALUES (${Object.keys(values).map((_, i) => `$${i + 1}`).join(', ')})`,
  Object.values(values),
];
const REFUSED = { ok: false, code: '42501' };
const denied = (o: Outcome) => ({ ok: o.ok, code: o.code });

/** Runs a key insert and then `rest` in one rolled-back transaction, as `role` or the owner. */
async function withKey(role: 'ledger_app' | 'owner', key: Values, rest: Array<[string, unknown[]]>): Promise<Outcome> {
  const all: Array<[string, unknown[]]> = [statement('shift_keys', key), ...rest];
  return role === 'owner'
    ? h.ownerTransaction(async (client) => run(client, all))
    : h.pools.app.withClient(async (client) => {
        await client.query('BEGIN');
        try {
          return await run(client, all);
        } finally {
          await client.query('ROLLBACK').catch(() => undefined);
        }
      });
}
async function run(client: { query(text: string, values?: unknown[]): Promise<unknown> }, all: Array<[string, unknown[]]>): Promise<Outcome> {
  try {
    for (const [text, values] of all) await client.query(text, values);
    return { ok: true };
  } catch (error) {
    const e = error as { code?: string; constraint?: string; message?: string };
    return { ok: false, code: e.code, constraint: e.constraint, message: e.message };
  }
}

/** A shift's row naming only granted columns. */
const shift = (where: Who, shiftId: string, more: Values = {}): Values => ({
  company_id: where.companyId, shift_id: shiftId, assignment_id: where.assignmentId, job_id: where.jobId, worker_id: where.workerId,
  status: 'ended', started_at: '2026-03-02T09:00:00.000Z', ended_at: '2026-03-02T10:00:00.000Z', offline_queued: false,
  end_received_at: '2026-03-02T10:00:00.000Z',
  recorded_by: where.workerId, ...more,
});
const heldRow = (where: Who, shiftId: string, more: Values = {}): Values => ({
  company_id: where.companyId, shift_id: shiftId, assignment_id: where.assignmentId, job_id: where.jobId, worker_id: where.workerId,
  started_at: '2026-03-02T09:00:00.000Z', ended_at: '2026-03-02T10:00:00.000Z', offline_queued: false, recorded_by: where.workerId, ...more,
});

/** Key and shift on the open job of A, or key and held record on the closed one. */
const insertShift = (more: Values = {}, at: Who = a.open, role: 'owner' | 'ledger_app' = 'owner'): Promise<Outcome> => {
  const id = randomUUID();
  return withKey(role, { company_id: at.companyId, shift_id: id }, [statement('shifts', shift(at, id, more))]);
};
const insertHeld = (more: Values = {}, at: Who = a.closed, role: 'owner' | 'ledger_app' = 'owner'): Promise<Outcome> => {
  const id = randomUUID();
  return withKey(role, { company_id: at.companyId, shift_id: id }, [statement('held_shifts', heldRow(at, id, more))]);
};

const rowOf = (table: Table): string => {
  const id = { shift_keys: a.ids.ended, shifts: a.ids.ended, held_shifts: a.ids.held }[table];
  return `company_id = '${a.w.companyId}' AND shift_id = '${id}'`;
};
const count = async (table: Table) =>
  (await h.ownerQuery<{ n: number }>(`SELECT count(*)::int AS n FROM operational.${table} WHERE ${rowOf(table)}`)).rows[0]!.n;

interface Found { name: string; type: string; nullable: boolean; fallback: string | null }
const columns = async (table: string): Promise<Found[]> =>
  (
    await h.ownerQuery<Found>(
      `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable, pg_get_expr(d.adbin, d.adrelid) AS fallback
         FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid = to_regclass('operational.' || $1::text) AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
      [table],
    )
  ).rows;

describe('G3-01 the columns of the shift tables', () => {
  it.each(TABLES)('G3-01: operational.%s has exactly the pinned columns, types, nullability and defaults', async (table) => {
    const want = SCHEMA_33[table].columns;
    const found = await columns(table);
    expect(found.map((f) => f.name).sort()).toEqual(Object.keys(want).sort());
    for (const f of found) {
      const w = want[f.name]!;
      expect([f.name, f.type, f.nullable]).toEqual([f.name, w.type, w.nullable]);
      if (w.fallback === 'some') expect(f.fallback, f.name).not.toBeNull();
      else if (w.fallback !== undefined) expect([f.name, f.fallback]).toEqual([f.name, w.fallback]);
      else expect([f.name, f.fallback]).toEqual([f.name, null]);
    }
  });
});

describe('G3-92 keys, checks, indexes and triggers of the shift tables', () => {
  it.each(TABLES)('G3-92: operational.%s has its keys and checks by name', async (table) => {
    const want = SCHEMA_33[table];
    const found = await h.ownerQuery<{ name: string; type: string; def: string; action: string }>(
      `SELECT conname AS name, contype AS type, pg_get_constraintdef(oid) AS def, confdeltype::text AS action
         FROM pg_constraint WHERE conrelid = to_regclass('operational.' || $1::text)`,
      [table],
    );
    // A constraint trigger is listed here too; the triggers have rows of their own.
    const keys = found.rows.filter((r) => r.type !== 'c' && r.type !== 't');
    expect(keys.map((k) => k.name).sort()).toEqual(Object.keys(want.keys).sort());
    for (const key of keys) {
      expect([key.name, key.def.replace(/ ON DELETE (RESTRICT|NO ACTION)/, '')]).toEqual([key.name, want.keys[key.name]]);
      if (key.type === 'f') expect([key.name, ['r', 'a'].includes(key.action)]).toEqual([key.name, true]);
    }
    expect(found.rows.filter((r) => r.type === 'c').map((r) => r.name).sort()).toEqual([...want.checks].sort());
  });

  it.each(TABLES)('G3-92: operational.%s has the indexes of 3.8 and 3.13', async (table) => {
    const found = await h.ownerQuery<{ name: string; columns: string; unique: boolean; predicate: string | null }>(
      `SELECT i.relname AS name, x.indisunique AS unique, pg_get_expr(x.indpred, x.indrelid) AS predicate,
              (SELECT string_agg(a.attname, ', ' ORDER BY k.ord) FROM unnest(x.indkey::int2[]) WITH ORDINALITY AS k(num, ord)
                 JOIN pg_attribute a ON a.attrelid = x.indrelid AND a.attnum = k.num) AS columns
         FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid
        WHERE x.indrelid = to_regclass('operational.' || $1::text) AND x.indisvalid`,
      [table],
    );
    const whole = found.rows.filter((r) => r.predicate === null).map((r) => r.columns);
    expect(SCHEMA_33[table].indexes.filter((i) => !whole.includes(i))).toEqual([]);
    const missing = (SCHEMA_33[table].partial ?? []).filter(
      (w) =>
        !found.rows.some(
          (r) =>
            r.predicate !== null && (w.name === undefined || r.name === w.name) && r.columns === w.columns && r.unique === w.unique &&
            w.where.every((part) => part.test(r.predicate!)),
        ),
    );
    expect(missing.map((m) => m.name ?? m.columns)).toEqual([]);
  });

  it.each(TABLES)('G3-92: operational.%s has its triggers, enabled, on their events', async (table) => {
    const found = await h.ownerQuery<{ name: string; bits: number; enabled: string }>(
      `SELECT tgname AS name, tgtype::int AS bits, tgenabled::text AS enabled FROM pg_trigger
        WHERE tgrelid = to_regclass('operational.' || $1::text) AND NOT tgisinternal`,
      [table],
    );
    const BIT = { DELETE: 8, UPDATE: 16, TRUNCATE: 32 } as const;
    for (const [name, event] of Object.entries(SCHEMA_33[table].triggers)) {
      const t = found.rows.find((r) => r.name === name);
      expect([name, t !== undefined && (t.bits & BIT[event]) !== 0 && ['O', 'A'].includes(t.enabled)]).toEqual([name, true]);
    }
  });
});

describe('G3-102 grants on the shift tables are exactly 3.10', () => {
  const has = async (role: string, table: string, column: string, privilege: string): Promise<boolean> =>
    (await h.ownerQuery<{ ok: boolean }>(`SELECT has_column_privilege($1, 'operational.' || $2::text, $3::text, $4) AS ok`, [role, table, column, privilege]))
      .rows[0]!.ok;

  it.each(TABLES)('G3-102: ledger_app reads operational.%s and inserts and updates exactly the listed columns', async (table) => {
    const names = Object.keys(SCHEMA_33[table].columns);
    const got: Record<string, string[]> = { SELECT: [], INSERT: [], UPDATE: [] };
    for (const name of names) for (const p of ['SELECT', 'INSERT', 'UPDATE']) if (await has('ledger_app', table, name, p)) got[p]!.push(name);
    expect(got.SELECT!.sort()).toEqual([...names].sort());
    expect(got.INSERT!.sort()).toEqual([...SCHEMA_33[table].insert].sort());
    expect(got.UPDATE!.sort()).toEqual([...SCHEMA_33[table].update].sort());
    const held = await h.ownerQuery<{ held: string[] }>(
      `SELECT coalesce(array_agg(p) FILTER (WHERE has_table_privilege('ledger_app', 'operational.' || $1::text, p)), '{}') AS held
         FROM unnest(ARRAY['DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'INSERT', 'UPDATE']) AS p`,
      [table],
    );
    expect(held.rows[0]!.held).toEqual([]);
  });

  it.each(TABLES.flatMap((t) => Object.keys(SCHEMA_33[t].columns).filter((c) => !SCHEMA_33[t].insert.includes(c)).map((c): [Table, string] => [t, c])))(
    'G3-102: an insert naming %s.%s is 42501',
    async (table, column) => {
      const id = randomUUID();
      const at = table === 'held_shifts' ? a.closed : a.open;
      const values: Values = table === 'shifts' ? shift(at, id) : table === 'held_shifts' ? heldRow(at, id) : { company_id: at.companyId, shift_id: id };
      const [text, params] = statement(table, values);
      const named = text.replace(') VALUES (', `, ${column}) VALUES (`).replace(/\)$/, ', DEFAULT)');
      const outcome =
        table === 'shift_keys'
          ? await asRole(h, 'ledger_app', named, params)
          : await withKey('ledger_app', { company_id: at.companyId, shift_id: id }, [[named, params]]);
      expect(denied(outcome)).toEqual(REFUSED);
    },
  );

  it('G3-102: twin, the app inserts an ended shift, an open one and a held record with the listed columns', async () => {
    expect(await insertShift({ end_received_at: '2026-03-02T10:00:01Z', pm_closed: false }, a.open, 'ledger_app')).toEqual({ ok: true });
    expect(await insertShift({ status: 'in_progress', ended_at: null, end_received_at: null }, a.free, 'ledger_app')).toEqual({ ok: true });
    expect(await insertHeld({ entry_reason: null, device_id: 'gate device', notes: 'gate', break_minutes: 1 }, a.closed, 'ledger_app')).toEqual({ ok: true });
  });
});

describe('G3-02 to 04 and 08 who may change the shift tables', () => {
  it.each(TABLES)('G3-02: DELETE and TRUNCATE on operational.%s are refused to app, worker and owner', async (table) => {
    expect(await count(table)).toBe(1);
    const remove = `DELETE FROM operational.${table} WHERE ${rowOf(table)}`;
    const truncate = `TRUNCATE operational.${table} CASCADE`;
    for (const role of ['ledger_app', 'ledger_worker'] as const) {
      expect([role, denied(await asRole(h, role, remove))]).toEqual([role, REFUSED]);
      expect([role, denied(await asRole(h, role, truncate))]).toEqual([role, REFUSED]);
    }
    expect(denied(await asOwner(h, remove))).toEqual(REFUSED);
    expect(denied(await asOwner(h, truncate))).toEqual(REFUSED);
  });

  it.each(TABLES)('G3-04: ledger_worker can neither read nor write operational.%s', async (table) => {
    for (const text of [`SELECT * FROM operational.${table}`, `UPDATE operational.${table} SET company_id = company_id`]) {
      expect([text, denied(await asRole(h, 'ledger_worker', text))]).toEqual([text, REFUSED]);
    }
    expect(denied(await asRole(h, 'ledger_worker', `INSERT INTO operational.${table} (company_id) VALUES ('${a.w.companyId}')`))).toEqual(REFUSED);
  });

  it('G3-03: a shift key takes no update, by app or owner', async () => {
    for (const change of ['shift_id = gen_random_uuid()', 'shift_id = shift_id', 'company_id = company_id']) {
      const update = `UPDATE operational.shift_keys SET ${change} WHERE ${rowOf('shift_keys')}`;
      expect(denied(await asRole(h, 'ledger_app', update))).toEqual(REFUSED);
      expect(denied(await asOwner(h, update))).toEqual(REFUSED);
    }
  });

  const another = (column: string): string => {
    if (['started_at', 'ended_at', 'received_at', 'start_received_at', 'created_at'].includes(column)) return `${column} - interval '1 day'`;
    if (column === 'break_minutes') return 'break_minutes + 1';
    if (column === 'notes' || column === 'device_id' || column === 'entry_reason') return "'Gate other'";
    if (column === 'offline_queued') return 'NOT offline_queued';
    return 'gen_random_uuid()';
  };

  // As the owner on the open shift and on the held record, where nothing but immutability refuses.
  it.each(SCHEMA_33.shifts.immutable)('G3-03: shifts.%s cannot be changed on an open shift, by app or owner', async (column) => {
    const update = `UPDATE operational.shifts SET ${column} = ${another(column)} WHERE company_id = '${a.w.companyId}' AND shift_id = '${a.ids.inProgress}'`;
    expect(denied(await asRole(h, 'ledger_app', update))).toEqual(REFUSED);
    expect(denied(await asOwner(h, update))).toEqual(REFUSED);
  });
  it.each(SCHEMA_33.held_shifts.immutable)('G3-03: held_shifts.%s cannot be changed, by app or owner', async (column) => {
    const update = `UPDATE operational.held_shifts SET ${column} = ${another(column)} WHERE ${rowOf('held_shifts')}`;
    expect(denied(await asRole(h, 'ledger_app', update))).toEqual(REFUSED);
    expect(denied(await asOwner(h, update))).toEqual(REFUSED);
  });

  it('G3-03: twin, the mutable columns of an open shift and of a held record change', async () => {
    const open = `UPDATE operational.shifts SET break_minutes = 1, notes = 'gate', device_id = 'gate', offline_queued = true, updated_at = now()
      WHERE shift_id = '${a.ids.inProgress}'`;
    expect(await asRole(h, 'ledger_app', open)).toEqual({ ok: true });
    expect(await asRole(h, 'ledger_app', `UPDATE operational.held_shifts SET updated_at = now() WHERE ${rowOf('held_shifts')}`)).toEqual({ ok: true });
  });

  it('G3-08: an ended shift refuses every update, by app and owner; an open one may be ended', async () => {
    for (const change of ['updated_at = now()', "notes = 'gate'", "status = 'in_progress', ended_at = NULL", "ended_at = ended_at + interval '1 minute'"]) {
      const update = `UPDATE operational.shifts SET ${change} WHERE ${rowOf('shifts')}`;
      expect([change, denied(await asRole(h, 'ledger_app', update))]).toEqual([change, REFUSED]);
      expect([change, denied(await asOwner(h, update))]).toEqual([change, REFUSED]);
    }
    const end = `UPDATE operational.shifts SET status = 'ended', ended_at = now(), end_received_at = now() WHERE shift_id = '${a.ids.inProgress}'`;
    expect(await asRole(h, 'ledger_app', end)).toEqual({ ok: true });
  });
});

const foreign = (constraint: string) => ({ ok: false, code: '23503', constraint });
const check = (constraint: string) => ({ ok: false, code: '23514', constraint });

describe('G3-05 a shift of A cannot name a row of B', () => {
  it.each<[string, () => Values]>([
    ['shifts_assignment_id_fkey', () => ({ assignment_id: b.open.assignmentId })],
    ['shifts_assignment_id_fkey', () => ({ job_id: b.open.jobId })],
    ['shifts_assignment_id_fkey', () => ({ worker_id: b.open.workerId })],
    // Another assignment of A on another job: the three columns go together.
    ['shifts_assignment_id_fkey', () => ({ assignment_id: a.other.assignmentId })],
    ['shifts_recorded_by_fkey', () => ({ recorded_by: b.w.ceo.userId })],
    ['shifts_pm_closed_by_fkey', () => ({ pm_closed: true, pm_closed_by: b.w.ceo.userId, pm_close_reason: 'gate' })],
  ])('G3-05: %s (%#)', async (constraint, change) => {
    expect(await insertShift()).toEqual({ ok: true });
    expect(await insertShift(change())).toMatchObject(foreign(constraint));
  });

  it.each<[string, () => Values]>([
    ['held_shifts_assignment_id_fkey', () => ({ assignment_id: b.closed.assignmentId })],
    ['held_shifts_assignment_id_fkey', () => ({ worker_id: a.closed2.workerId, recorded_by: a.closed2.workerId })],
    ['held_shifts_recorded_by_fkey', () => ({ recorded_by: b.w.ceo.userId, entry_reason: 'gate' })],
  ])('G3-05: %s (%#)', async (constraint, change) => {
    expect(await insertHeld()).toEqual({ ok: true });
    expect(await insertHeld(change())).toMatchObject(foreign(constraint));
  });

  it('G3-05: held_shifts_decided_by_fkey', async () => {
    const decideBy = (by: string) =>
      asOwner(h, `UPDATE operational.held_shifts SET status = 'declined', decided_by = $1, decided_at = now(), decision_reason = 'gate' WHERE ${rowOf('held_shifts')}`, [by]);
    expect(await decideBy(a.w.ceo.userId)).toEqual({ ok: true });
    expect(await decideBy(b.w.ceo.userId)).toMatchObject(foreign('held_shifts_decided_by_fkey'));
  });

  it('G3-05: a shift and a held record need their key: shifts_shift_id_fkey and held_shifts_shift_id_fkey', async () => {
    expect(await asOwner(h, ...statement('shifts', shift(a.open, randomUUID())))).toMatchObject(foreign('shifts_shift_id_fkey'));
    expect(await asOwner(h, ...statement('held_shifts', heldRow(a.closed, randomUUID())))).toMatchObject(foreign('held_shifts_shift_id_fkey'));
    // B's key does not serve A.
    const id = randomUUID();
    expect(await withKey('owner', { company_id: b.w.companyId, shift_id: id }, [statement('shifts', shift(a.open, id))])).toMatchObject(
      foreign('shifts_shift_id_fkey'),
    );
  });
});

describe('G3-07 one shift id in two companies', () => {
  it('G3-07: both companies store a shift and a key under one id', async () => {
    const shiftId = randomUUID();
    await seedShift(h, { ...a.open, shiftId });
    await seedShift(h, { ...b.open, shiftId });
    const found = await h.ownerQuery<{ n: number }>('SELECT count(*)::int AS n FROM operational.shifts WHERE shift_id = $1', [shiftId]);
    expect(found.rows[0]!.n).toBe(2);
    const held = randomUUID();
    await seedHeld(h, { ...a.closed, shiftId: held });
    await seedHeld(h, { ...b.closed, shiftId: held });
  });
});

const long = (n: number) => 'a'.repeat(n);
const SEPARATOR = 'a\u2028b';
/** [what, change, constraint, or null when it is accepted]. */
const SHIFT_RULES: Array<[string, Values, string | null]> = [
  ['an unknown status', { status: 'open' }, 'shifts_status_check'],
  ['in progress with an end', { status: 'in_progress' }, 'shifts_ended_check'],
  ['ended with no end', { ended_at: null }, 'shifts_ended_check'],
  ['ended with no receipt time', { end_received_at: null }, 'shifts_ended_check'],
  ['in progress with a receipt time', { status: 'in_progress', ended_at: null }, 'shifts_ended_check'],
  ['an end at the start', { ended_at: '2026-03-02T09:00:00.000Z' }, 'shifts_interval_check'],
  ['an end a microsecond after the start', { ended_at: '2026-03-02T09:00:00.000001Z' }, null],
  ['a negative break', { break_minutes: -1 }, 'shifts_break_check'],
  ['a break as long as the shift', { break_minutes: 60 }, 'shifts_break_check'],
  ['a break a minute shorter', { break_minutes: 59 }, null],
  ['empty notes', { notes: '' }, 'shifts_notes_check'],
  ['notes of 2001', { notes: long(2001) }, 'shifts_notes_check'],
  ['notes of 2000 on two lines', { notes: `${long(1998)}\nb` }, null],
  ['notes with a line separator', { notes: SEPARATOR }, 'shifts_notes_check'],
  ['an empty device id', { device_id: '' }, 'shifts_device_id_check'],
  ['a device id of 101', { device_id: long(101) }, 'shifts_device_id_check'],
  ['a device id of 100', { device_id: long(100) }, null],
  ['a device id of two lines', { device_id: 'a\nb' }, 'shifts_device_id_check'],
];

describe('G3-92 each CHECK of a shift and of a held record', () => {
  it.each(SHIFT_RULES)('G3-92: a shift with %s', async (_what, change, constraint) => {
    const got = await insertShift(change);
    expect(constraint === null ? got : { ok: got.ok, code: got.code, constraint: got.constraint }).toEqual(constraint === null ? { ok: true } : check(constraint));
  });

  const closedBy = () => ({ pm_closed: true, pm_closed_by: a.w.ceo.userId, pm_close_reason: 'gate' });
  it.each<[string, () => Values, boolean]>([
    ['closed, by whom and why', closedBy, true],
    ['closed with no person', () => ({ ...closedBy(), pm_closed_by: null }), false],
    ['closed with no reason', () => ({ ...closedBy(), pm_close_reason: null }), false],
    ['not closed with a person', () => ({ ...closedBy(), pm_closed: false }), false],
    ['a reason of 1001', () => ({ ...closedBy(), pm_close_reason: long(1001) }), false],
    ['an empty reason', () => ({ ...closedBy(), pm_close_reason: '' }), false],
    ['a reason of 1000', () => ({ ...closedBy(), pm_close_reason: long(1000) }), true],
  ])('G3-92: shifts_pm_closed_check: %s', async (_what, change, accepted) => {
    const got = await insertShift(change());
    if (accepted) expect(got).toEqual({ ok: true });
    else expect(got).toMatchObject(check('shifts_pm_closed_check'));
  });

  it.each<[string, Values, string | null]>([
    ['an end at the start', { ended_at: '2026-03-02T09:00:00.000Z' }, 'held_shifts_interval_check'],
    ['a break as long as the shift', { break_minutes: 60 }, 'held_shifts_break_check'],
    ['a break a minute shorter', { break_minutes: 59 }, null],
    ['empty notes', { notes: '' }, 'held_shifts_notes_check'],
    ['a device id of 101', { device_id: long(101) }, 'held_shifts_device_id_check'],
    ['an entry reason on the worker\'s own', { entry_reason: 'gate' }, 'held_shifts_entry_reason_check'],
  ])('G3-92: a held record with %s', async (_what, change, constraint) => {
    const got = await insertHeld(change);
    if (constraint === null) expect(got).toEqual({ ok: true });
    else expect(got).toMatchObject(check(constraint));
  });

  it('G3-92: a hand entry needs its reason of 1 to 1000', async () => {
    const by = a.w.ceo.userId;
    expect(await insertHeld({ recorded_by: by, entry_reason: long(1000) })).toEqual({ ok: true });
    for (const entry_reason of [null, '', long(1001)]) {
      expect(await insertHeld({ recorded_by: by, entry_reason })).toMatchObject(check('held_shifts_entry_reason_check'));
    }
  });

  it('G3-92: held_shifts_status_check and _decision_check', async () => {
    const set = (values: string) => asOwner(h, `UPDATE operational.held_shifts SET ${values} WHERE ${rowOf('held_shifts')}`);
    const by = `decided_by = '${a.w.ceo.userId}'`;
    expect(await set(`status = 'declined', ${by}, decided_at = now(), decision_reason = 'gate'`)).toEqual({ ok: true });
    for (const values of [
      `status = 'declined'`,
      `status = 'declined', ${by}, decided_at = now()`,
      `status = 'declined', ${by}, decision_reason = 'gate'`,
      `status = 'declined', decided_at = now(), decision_reason = 'gate'`,
      `${by}, decided_at = now(), decision_reason = 'gate'`,
      `status = 'declined', ${by}, decided_at = now(), decision_reason = ''`,
      `status = 'declined', ${by}, decided_at = now(), decision_reason = '${long(1001)}'`,
    ]) {
      expect([values, (await set(values)).constraint]).toEqual([values, 'held_shifts_decision_check']);
    }
  });
});

describe('G3-29 one shift in progress for a worker', () => {
  it('G3-29: a second open row is refused by shifts_one_open_key, for the owner and the app; an ended one is not', async () => {
    // `inProgress` is worker1's open shift.
    for (const role of ['owner', 'ledger_app'] as const) {
      expect(await insertShift({ status: 'in_progress', ended_at: null, end_received_at: null }, a.other, role)).toMatchObject({
        ok: false, code: '23505', constraint: 'shifts_one_open_key',
      });
      expect(await insertShift({}, a.other, role)).toEqual({ ok: true });
    }
    // Once the open one is ended, a new one may start.
    await h.ownerQuery(`UPDATE operational.shifts SET status = 'ended', ended_at = now(), end_received_at = now() WHERE shift_id = $1`, [a.ids.inProgress]);
    expect(await insertShift({ status: 'in_progress', ended_at: null, end_received_at: null }, a.other)).toEqual({ ok: true });
  });
});

async function openShiftOfANewWorker(): Promise<{ shiftId: string; workerId: string }> {
  const { userId } = await seedUser(h, { companyId: a.w.companyId, role: 'worker' });
  await h.ownerQuery(
    `INSERT INTO operational.worker_profiles (company_id, user_id, classification, created_by) VALUES ($1, $2, 'employee', $3)`,
    [a.w.companyId, userId, a.w.ceo.userId],
  );
  const made = await job(h, a.w, { status: 'active', workers: [userId] });
  const shiftId = await seedShift(h, { ...who(a.w, made), workerId: userId, endedAt: null });
  return { shiftId, workerId: userId };
}

describe('G3-163 the shift triggers and the held records', () => {
  const held = () => a.ids.held;
  /** The seeded record's own values, as a shift. */
  const matching = async (): Promise<Values> => {
    const found = await h.ownerQuery<Values>(
      `SELECT company_id, shift_id, assignment_id, job_id, worker_id, 'ended' AS status, started_at::text, ended_at::text, break_minutes, notes,
              device_id, offline_queued, recorded_by, received_at::text AS end_received_at FROM operational.held_shifts WHERE shift_id = $1`,
      [held()],
    );
    return found.rows[0]!;
  };

  it('G3-163: no shift is added to a finished job without a held record', async () => {
    for (const at of [a.closed, a.cancelled]) {
      expect(denied(await insertShift({}, at))).toEqual(REFUSED);
      expect(denied(await insertShift({}, at, 'ledger_app'))).toEqual(REFUSED);
    }
    expect(await insertShift({}, a.open)).toEqual({ ok: true });
  });

  it('G3-163: the matching shift is accepted by app and owner, and takes the record\'s receipt time', async () => {
    const values = await matching();
    expect(await asRole(h, 'ledger_app', ...statement('shifts', values))).toEqual({ ok: true });
    const copied = await h.ownerTransaction(async (client) => {
      await client.query(...statement('shifts', values));
      return (
        await client.query<{ same: boolean }>(
          `SELECT s.start_received_at = h.received_at AS same FROM operational.shifts s JOIN operational.held_shifts h USING (company_id, shift_id)
            WHERE s.shift_id = $1`,
          [held()],
        )
      ).rows[0]!.same;
    });
    expect(copied).toBe(true);
  });

  it.each<[string, () => Values]>([
    ['job', () => ({ job_id: a.cancelled.jobId, assignment_id: a.cancelled.assignmentId })],
    ['an open job', () => ({ job_id: a.open.jobId, assignment_id: a.open.assignmentId })],
    ['worker', () => ({ worker_id: a.closed2.workerId, assignment_id: a.closed2.assignmentId })],
    ['start', () => ({ started_at: '2026-03-02T09:00:00.000Z' })],
    ['end', () => ({ ended_at: '2999-01-01T00:00:00Z' })],
    ['break', () => ({ break_minutes: 1 })],
    ['notes', () => ({ notes: 'gate other' })],
    ['recorder', () => ({ recorded_by: a.w.ceo.userId })],
    ['device', () => ({ device_id: 'gate other device' })],
    ['offline mark', () => ({ offline_queued: true })],
    ['closer', () => ({ pm_closed: true, pm_closed_by: a.w.ceo.userId, pm_close_reason: 'gate' })],
    ['receipt time', () => ({ end_received_at: '2026-03-02T10:00:00.000Z' })],
  ])('G3-163: a shift under a held record\'s id with another %s is refused', async (_what, change) => {
    const values = { ...(await matching()), ...change() };
    expect(denied(await asOwner(h, ...statement('shifts', values)))).toEqual(REFUSED);
    expect(denied(await asRole(h, 'ledger_app', ...statement('shifts', values)))).toEqual(REFUSED);
  });

  it.each(['accepted', 'declined'] as const)('G3-163: once the record is %s no shift is inserted for it again', async (status) => {
    const shiftId = await seedHeld(h, a.closed2);
    await seedDecision(h, a.w.companyId, shiftId, status, a.w.ceo.userId);
    if (status === 'declined') {
      // The record's own values: only its status is the reason.
      const own = (
        await h.ownerQuery<Values>(
          `SELECT company_id, shift_id, assignment_id, job_id, worker_id, 'ended' AS status, started_at::text, ended_at::text, break_minutes, notes,
                  device_id, offline_queued, recorded_by, received_at::text AS end_received_at FROM operational.held_shifts WHERE shift_id = $1`,
          [shiftId],
        )
      ).rows[0]!;
      expect(denied(await asOwner(h, ...statement('shifts', own)))).toEqual(REFUSED);
    }
    // The record is final.
    for (const change of ['updated_at = now()', "status = 'held', decided_by = NULL, decided_at = NULL, decision_reason = NULL", "decision_reason = 'gate'"]) {
      const update = `UPDATE operational.held_shifts SET ${change} WHERE shift_id = '${shiftId}'`;
      expect([change, denied(await asRole(h, 'ledger_app', update))]).toEqual([change, REFUSED]);
      expect([change, denied(await asOwner(h, update))]).toEqual([change, REFUSED]);
    }
  });

  it('G3-163: a record is held for a finished job only, and not for an id that has a shift', async () => {
    expect(await insertHeld({}, a.closed)).toEqual({ ok: true });
    expect(await insertHeld({}, a.cancelled, 'ledger_app')).toEqual({ ok: true });
    for (const role of ['owner', 'ledger_app'] as const) expect(denied(await insertHeld({}, a.open, role))).toEqual(REFUSED);
    // The ended shift's job is open; a held record of a finished job cannot take its id.
    const taken = statement('held_shifts', heldRow(a.closed, a.ids.ended));
    expect(denied(await asOwner(h, ...taken))).toEqual(REFUSED);
    expect(denied(await asRole(h, 'ledger_app', ...taken))).toEqual(REFUSED);
  });

  it('G3-163: `accepted` needs the shift and `declined` needs none', async () => {
    const decide = (status: string) =>
      `UPDATE operational.held_shifts SET status = '${status}', decided_by = '${a.w.ceo.userId}', decided_at = now(), decision_reason = 'gate'
        WHERE shift_id = '${held()}'`;
    expect(denied(await asOwner(h, decide('accepted')))).toEqual(REFUSED);
    expect(await asOwner(h, decide('declined'))).toEqual({ ok: true });
    const insertThen = async (status: string) =>
      h.ownerTransaction(async (client) => run(client, [statement('shifts', await matching()), [decide(status), []]]));
    expect(await insertThen('accepted')).toEqual({ ok: true });
    expect(denied(await insertThen('declined'))).toEqual(REFUSED);
  });

  /** The statements in one transaction that commits, as the application role; what refused them, if anything. */
  const committed = (all: Array<[string, unknown[]]>): Promise<Outcome> =>
    h.pools.app.withClient(async (client) => {
      await client.query('BEGIN');
      try {
        const done = await run(client, all);
        if (!done.ok) return done;
        return await run(client, [['COMMIT', []]]);
      } finally {
        await client.query('ROLLBACK').catch(() => undefined);
      }
    });
  const valuesOf = async (shiftId: string): Promise<Values> => ({
    ...(await h.ownerQuery<Values>(
      `SELECT company_id, shift_id, assignment_id, job_id, worker_id, 'ended' AS status, started_at::text, ended_at::text, break_minutes, notes,
              device_id, offline_queued, recorded_by, received_at::text AS end_received_at FROM operational.held_shifts WHERE shift_id = $1`,
      [shiftId],
    )).rows[0]!,
  });
  const decision = (shiftId: string, by: string): [string, unknown[]] => [
    `UPDATE operational.held_shifts SET status = 'accepted', decided_by = $2, decided_at = now(), decision_reason = 'gate' WHERE shift_id = $1`,
    [shiftId, by],
  ];

  it('G3-163: a shift left beside a `held` record is refused at commit; with the record accepted it commits', async () => {
    const shiftId = await seedHeld(h, a.closed2);
    const insert = statement('shifts', await valuesOf(shiftId));
    expect(denied(await committed([insert]))).toEqual(REFUSED);
    expect((await h.ownerQuery('SELECT 1 FROM operational.shifts WHERE shift_id = $1', [shiftId])).rows).toEqual([]);
    expect(await committed([insert, decision(shiftId, a.w.ceo.userId)])).toEqual({ ok: true });
  });

  it('G3-163: a hand entry\'s shift names its typist as closer and its reason, no other', async () => {
    const shiftId = await seedHeld(h, { ...a.closed2, recordedBy: a.w.pm1.userId, entryReason: 'Gate entry reason' });
    const closed = { pm_closed: true, pm_closed_by: a.w.pm1.userId, pm_close_reason: 'Gate entry reason' };
    const base = await valuesOf(shiftId);
    for (const wrong of [{ pm_closed: false }, { ...closed, pm_closed_by: a.w.ceo.userId }, { ...closed, pm_close_reason: 'gate other' }]) {
      expect([wrong, denied(await committed([statement('shifts', { ...base, ...wrong }), decision(shiftId, a.w.ceo.userId)]))]).toEqual([wrong, REFUSED]);
    }
    expect(await committed([statement('shifts', { ...base, ...closed }), decision(shiftId, a.w.ceo.userId)])).toEqual({ ok: true });
  });

  it('G3-163: nobody accepts their own hours, by direct SQL', async () => {
    const shiftId = await seedHeld(h, a.closed2);
    const insert = statement('shifts', await valuesOf(shiftId));
    expect(await committed([insert, decision(shiftId, a.closed2.workerId)])).toMatchObject(check('held_shifts_decision_check'));
    expect(await committed([insert, decision(shiftId, a.w.ceo.userId)])).toEqual({ ok: true });
  });

  it('G3-163: nobody closes or types their own shift, by direct SQL', async () => {
    const closedBy = (by: string) => ({ pm_closed: true, pm_closed_by: by, pm_close_reason: 'gate' });
    expect(await insertShift(closedBy(a.open.workerId), a.open, 'ledger_app')).toMatchObject(check('shifts_pm_closed_check'));
    expect(await insertShift(closedBy(a.w.ceo.userId), a.open, 'ledger_app')).toEqual({ ok: true });
    // An open shift of its own: the seeded one is ended by the rows of G3-29.
    const open = await openShiftOfANewWorker();
    const end = (by: string) =>
      `UPDATE operational.shifts SET status = 'ended', ended_at = now(), end_received_at = now(), pm_closed = true, pm_closed_by = '${by}',
              pm_close_reason = 'gate' WHERE shift_id = '${open.shiftId}'`;
    expect(await asRole(h, 'ledger_app', end(open.workerId))).toMatchObject(check('shifts_pm_closed_check'));
    expect(await asRole(h, 'ledger_app', end(a.w.ceo.userId))).toEqual({ ok: true });
  });

  it('G3-163: an open shift is not ended without its receipt time', async () => {
    const { shiftId } = await openShiftOfANewWorker();
    const end = (more: string) => `UPDATE operational.shifts SET status = 'ended', ended_at = now()${more} WHERE shift_id = '${shiftId}'`;
    expect(await asRole(h, 'ledger_app', end(''))).toMatchObject(check('shifts_ended_check'));
    expect(await asRole(h, 'ledger_app', end(', end_received_at = now()'))).toEqual({ ok: true });
  });

  it('G3-163: one id once in shift_keys', async () => {
    const [text, values] = statement('shift_keys', { company_id: a.w.companyId, shift_id: a.ids.ended });
    expect(await asOwner(h, text, values)).toMatchObject({ ok: false, code: '23505', constraint: 'shift_keys_pkey' });
  });
});
