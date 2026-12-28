/**
 * The final lists, which only G4 asserts: the tables of `operational` with their columns, grants, keys, checks, indexes
 * and triggers, its functions, every route with its roles, and every audit type and event. Nothing else exists. Spec:
 * docs/backend/phases/PHASE-3-operational.md 3.9, 3.10, 3.12, 6.1, 6.2, 7, 8, 9.15.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ModuleDeps, UnitOfWork } from '../../../platform/index.ts';
import { asOwner, asRole } from '../../support/phase1/db-outcome.ts';
import { call, nameOf, ROUTES, type Method, type Role } from '../../support/phase3/api.ts';
import { nameOf32, ROUTES_32 } from '../../support/phase3/api-2.ts';
import { bench34, BOTH, itemBody, ROUTES_34, seedItem } from '../../support/phase3/items.ts';
import { loadOperational } from '../../support/phase3/part-1.ts';
import { operationalRunner } from '../../support/phase3/runner.ts';
import { SCHEMA, type Table } from '../../support/phase3/schema.ts';
import { SCHEMA_33 } from '../../support/phase3/schema-3.ts';
import { SCHEMA_34 } from '../../support/phase3/schema-4.ts';
import { completedBody, endBody, handBody, jobFor, ROUTES_33 } from '../../support/phase3/shifts.ts';
import { day, MARKERS_32, seedJobRate } from '../../support/phase3/part-2.ts';

const rows = bench34();
const ALL: Readonly<Record<string, Table>> = { ...SCHEMA, ...SCHEMA_33, ...SCHEMA_34 };
const TABLES = Object.keys(ALL).sort();

const h = () => rows.harness();

/** Where `schema.ts` lets a key be either of two, the one of 0013 and 0019. */
const PINNED: Readonly<Record<string, string>> = {
  worker_rates_pkey: 'PRIMARY KEY (company_id, rate_id)',
  job_worker_rates_pkey: 'PRIMARY KEY (company_id, job_rate_id)',
};
const oneOf = (name: string, def: string | readonly string[]): string => PINNED[name] ?? (typeof def === 'string' ? def : def[0]!);

describe('G3-01, 92, 102 the whole schema', () => {
  it('G3-01: the tables of `operational` are exactly those of section 3, with no view, sequence of its own or type beside them', async () => {
    const found = await h().ownerQuery<{ name: string; kind: string }>(
      `SELECT c.relname AS name, c.relkind AS kind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'operational' AND c.relkind NOT IN ('i', 'S')`,
    );
    expect(found.rows.filter((r) => r.kind === 'r').map((r) => r.name).sort()).toEqual(TABLES);
    expect(found.rows.filter((r) => r.kind !== 'r')).toEqual([]);
    // The only sequences are those of the identity columns of the rate tables.
    const sequences = await h().ownerQuery<{ table: string }>(
      `SELECT t.relname AS table FROM pg_class s JOIN pg_namespace n ON n.oid = s.relnamespace
         JOIN pg_depend d ON d.objid = s.oid AND d.deptype = 'i' JOIN pg_class t ON t.oid = d.refobjid
        WHERE n.nspname = 'operational' AND s.relkind = 'S' ORDER BY 1`,
    );
    expect(sequences.rows.map((r) => r.table)).toEqual(['job_worker_rates', 'worker_rates']);
    const every = await h().ownerQuery<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'operational' AND c.relkind = 'S'`,
    );
    expect(every.rows[0]!.n).toBe(2);
    const types = await h().ownerQuery<{ name: string }>(
      `SELECT t.typname AS name FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
        WHERE n.nspname = 'operational' AND t.typtype NOT IN ('c', 'b')`,
    );
    expect(types.rows).toEqual([]);
  });

  it.each(TABLES)('G3-01: operational.%s has its columns and no other', async (table) => {
    const found = await h().ownerQuery<{ name: string; type: string; nullable: boolean }>(
      `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable FROM pg_attribute a
        WHERE a.attrelid = to_regclass('operational.' || $1::text) AND a.attnum > 0 AND NOT a.attisdropped`,
      [table],
    );
    const want = ALL[table]!.columns;
    const names = found.rows.map((r) => r.name);
    expect(names.filter((n) => !(n in want))).toEqual([]);
    expect(Object.keys(want).filter((n) => !want[n]!.optional && !names.includes(n))).toEqual([]);
    for (const col of found.rows) {
      const pinned = want[col.name]!;
      expect([col.name, col.type, pinned.anyNull ? pinned.nullable : col.nullable]).toEqual([col.name, pinned.type, pinned.nullable]);
    }
  });

  it.each(TABLES)('G3-92: operational.%s has exactly its keys, foreign keys, checks and triggers', async (table) => {
    const want = ALL[table]!;
    const found = await h().ownerQuery<{ name: string; type: string }>(
      `SELECT conname AS name, contype AS type FROM pg_constraint WHERE conrelid = to_regclass('operational.' || $1::text)`,
      [table],
    );
    const named = (check: boolean) => found.rows.filter((r) => (r.type === 'c') === check && r.type !== 't').map((r) => r.name).sort();
    expect(named(false)).toEqual(Object.keys(want.keys).sort());
    expect(named(true)).toEqual([...want.checks].sort());
    const triggers = await h().ownerQuery<{ name: string }>(
      `SELECT tgname AS name FROM pg_trigger WHERE tgrelid = to_regclass('operational.' || $1::text) AND NOT tgisinternal`,
      [table],
    );
    // 3.12 gives the shift table two more: its insert rule and the check at commit.
    const extra = table === 'shifts' ? ['shifts_enforce_accepted', 'shifts_enforce_insert'] : table === 'held_shifts' ? ['held_shifts_enforce_insert'] : [];
    expect(triggers.rows.map((r) => r.name).sort()).toEqual([...Object.keys(want.triggers), ...extra].sort());
  });

  it.each(TABLES)('G3-92: operational.%s has exactly its indexes, those of its keys included', async (table) => {
    const want = ALL[table]!;
    const found = await h().ownerQuery<{ columns: string; partial: boolean; unique: boolean }>(
      `SELECT x.indpred IS NOT NULL AS partial, x.indisunique AS unique,
              (SELECT string_agg(a.attname, ', ' ORDER BY k.ord) FROM unnest(x.indkey::int2[]) WITH ORDINALITY AS k(num, ord)
                 JOIN pg_attribute a ON a.attrelid = x.indrelid AND a.attnum = k.num) AS columns
         FROM pg_index x WHERE x.indrelid = to_regclass('operational.' || $1::text)`,
      [table],
    );
    const ofKeys = Object.entries(want.keys)
      .map(([name, def]) => oneOf(name, def))
      .filter((def) => /^(PRIMARY KEY|UNIQUE)/.test(def))
      .map((def) => /\(([^)]*)\)/.exec(def)![1]!);
    const whole = found.rows.filter((r) => !r.partial).map((r) => r.columns);
    // No two on the same columns, and unique exactly where a key or a partial rule says so.
    expect([...whole].sort()).toEqual([...new Set([...want.indexes, ...ofKeys])].sort());
    expect(found.rows.filter((r) => !r.partial && r.unique).map((r) => r.columns).sort()).toEqual([...new Set(ofKeys)].sort());
    expect(found.rows.filter((r) => r.partial).map((r) => `${r.columns} ${r.unique}`).sort()).toEqual(
      (want.partial ?? []).map((p) => `${p.columns} ${p.unique}`).sort(),
    );
  });

  it.each(TABLES)('G3-102: on operational.%s the app reads all, writes exactly the columns of 3.10, and nothing else is granted', async (table) => {
    const want = ALL[table]!;
    const found = await h().ownerQuery<{ role: string; column: string; privilege: string }>(
      `SELECT r.role, a.attname AS column, p.privilege
         FROM (VALUES ('ledger_app'), ('ledger_worker'), ('ledger_runtime')) AS r(role)
        CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')) AS p(privilege)
         JOIN pg_attribute a ON a.attrelid = to_regclass('operational.' || $1::text) AND a.attnum > 0 AND NOT a.attisdropped
        WHERE has_column_privilege(r.role, a.attrelid, a.attnum, p.privilege)`,
      [table],
    );
    const granted = (role: string, privilege: string) => found.rows.filter((r) => r.role === role && r.privilege === privilege).map((r) => r.column).sort();
    expect(granted('ledger_app', 'INSERT')).toEqual([...want.insert].sort());
    expect(granted('ledger_app', 'UPDATE')).toEqual([...want.update].sort());
    expect(granted('ledger_app', 'SELECT').filter((n) => !(n in want.columns))).toEqual([]);
    expect(granted('ledger_app', 'SELECT').length).toBeGreaterThanOrEqual(Object.values(want.columns).filter((c) => !c.optional).length);
    expect(found.rows.filter((r) => r.role !== 'ledger_app' || r.privilege === 'REFERENCES')).toEqual([]);
    const whole = await h().ownerQuery<{ role: string; privilege: string }>(
      `SELECT r.role, p.privilege FROM (VALUES ('ledger_app'), ('ledger_worker'), ('ledger_runtime'), ('public')) AS r(role)
        CROSS JOIN (VALUES ('DELETE'), ('TRUNCATE'), ('TRIGGER'), ('INSERT'), ('UPDATE')) AS p(privilege)
        WHERE has_table_privilege(r.role, to_regclass('operational.' || $1::text), p.privilege)`,
      [table],
    );
    expect(whole.rows).toEqual([]);
  });

  it('G3-102: every privilege of the schema, its tables, sequences, columns and functions, to any role but the owner, is one of 3.10', async () => {
    const found = await h().ownerQuery<{ grant: string }>(
      `WITH acl AS (
         SELECT 'schema' AS object, n.nspowner AS owner, a.* FROM pg_namespace n, aclexplode(n.nspacl) a WHERE n.nspname = 'operational'
         UNION ALL
         SELECT c.relname, c.relowner, a.* FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace, aclexplode(c.relacl) a
          WHERE n.nspname = 'operational'
         UNION ALL
         SELECT c.relname || '.' || t.attname, c.relowner, a.* FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           JOIN pg_attribute t ON t.attrelid = c.oid, aclexplode(t.attacl) a WHERE n.nspname = 'operational'
         UNION ALL
         SELECT p.proname || '()', p.proowner, a.* FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace,
                aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE n.nspname = 'operational'
       )
       SELECT object || ' ' || CASE WHEN grantee = 0 THEN 'public' ELSE pg_get_userbyid(grantee) END || ' ' || privilege_type
              || CASE WHEN is_grantable THEN ' grantable' ELSE '' END AS grant
         FROM acl WHERE grantee <> owner`,
    );
    const wanted = [
      'schema ledger_app USAGE',
      ...TABLES.flatMap((t) => [
        `${t} ledger_app SELECT`,
        ...ALL[t]!.insert.map((col) => `${t}.${col} ledger_app INSERT`),
        ...ALL[t]!.update.map((col) => `${t}.${col} ledger_app UPDATE`),
      ]),
    ];
    expect(found.rows.map((r) => r.grant).sort()).toEqual(wanted.sort());
  });

  it.each(BOTH)('G3-102: an insert of a %s that names a withheld column is 42501', async (_name, list) => {
    const { h: harness, w } = await rows.fresh();
    const { jobId } = await jobFor(harness, w);
    for (const [column, value] of [['created_at', 'now()'], ['updated_at', 'now()'], ['removed_at', 'NULL'], ['removed_by', 'NULL']]) {
      const done = await asRole(
        harness, 'ledger_app',
        `INSERT INTO operational.${list.table} (company_id, ${list.column}, job_id, title, status, created_by, ${column}) VALUES ($1, $2, $3, 'gate', $4, $5, ${value})`,
        [w.companyId, randomUUID(), jobId, list.statuses[0], w.ceo.userId],
      );
      expect([column, done]).toEqual([column, expect.objectContaining({ ok: false, code: '42501' })]);
    }
  });

  it.each(Object.keys(SCHEMA_34))('G3-92: operational.%s: each key as defined, each trigger refuses its event and is on, the defaults', async (table) => {
    const want = ALL[table]!;
    const keys = await h().ownerQuery<{ name: string; def: string }>(
      `SELECT conname AS name, pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conrelid = to_regclass('operational.' || $1::text) AND contype IN ('p', 'u', 'f')`,
      [table],
    );
    expect(Object.fromEntries(keys.rows.map((k) => [k.name, k.def.replace(/ ON DELETE (RESTRICT|NO ACTION)/, '')]))).toEqual(want.keys);
    const triggers = await h().ownerQuery<{ name: string; bits: number; enabled: string }>(
      `SELECT tgname AS name, tgtype::int AS bits, tgenabled::text AS enabled FROM pg_trigger
        WHERE tgrelid = to_regclass('operational.' || $1::text) AND NOT tgisinternal`,
      [table],
    );
    const BIT = { DELETE: 8, UPDATE: 16, TRUNCATE: 32 } as const;
    for (const [name, event] of Object.entries(want.triggers)) {
      const found = triggers.rows.find((t) => t.name === name)!;
      expect([name, (found.bits & BIT[event]) !== 0, ['O', 'A'].includes(found.enabled)]).toEqual([name, true, true]);
    }
    const defaults = await h().ownerQuery<{ name: string; expression: string }>(
      `SELECT a.attname AS name, pg_get_expr(d.adbin, d.adrelid) AS expression FROM pg_attribute a JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid = to_regclass('operational.' || $1::text)`,
      [table],
    );
    expect(Object.fromEntries(defaults.rows.map((r) => [r.name, r.expression]))).toEqual({ created_at: 'clock_timestamp()', updated_at: 'clock_timestamp()' });
  });

  // The plan names no function: these are the names at the time of this gate.
  it('G3-92: the functions of `operational` are these, each behind a trigger, and no other', async () => {
    const found = await h().ownerQuery<{ name: string; used: boolean }>(
      `SELECT p.proname AS name, EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgfoid = p.oid) AS used
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'operational'`,
    );
    expect(found.rows.map((f) => f.name).sort()).toEqual([
      'enforce_columns', 'enforce_held_insert', 'enforce_shift_accepted', 'enforce_shift_insert', 'refuse_delete', 'refuse_update',
    ]);
    expect(found.rows.filter((f) => !f.used)).toEqual([]);
  });
});

describe('G3-02, 03, 103 the two item tables', () => {
  async function scene() {
    const at = await rows.fresh();
    const { jobId } = await jobFor(at.h, at.w);
    return { ...at, jobId };
  }
  const by = (harness: ReturnType<typeof h>, role: 'ledger_app' | 'owner', text: string) =>
    role === 'owner' ? asOwner(harness, text) : asRole(harness, role, text);
  const refused = (code: string, constraint?: string) => ({ ok: false, code, ...(constraint ? { constraint } : {}) });

  it.each(BOTH)('G3-02: a %s row the checks forbid is refused; the longest allowed is taken', async (_name, list) => {
    const { h: harness, w, jobId } = await scene();
    const insert = (values: Record<string, unknown>) => {
      const all: Record<string, unknown> = {
        company_id: w.companyId, [list.column]: randomUUID(), job_id: jobId, title: 'gate', status: list.statuses[0], created_by: w.ceo.userId, ...values,
      };
      const names = Object.keys(all);
      return asRole(
        harness, 'ledger_app',
        `INSERT INTO operational.${list.table} (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`,
        names.map((n) => all[n]),
      );
    };
    for (const title of ['', ' gate', 'gate ', 'a\nb', 'a'.repeat(201)]) {
      expect([title, await insert({ title })]).toEqual([title, expect.objectContaining(refused('23514', `${list.table}_title_check`))]);
    }
    for (const description of ['', ' gate', 'a\tb', 'a'.repeat(4001)]) {
      expect([description, await insert({ description })]).toEqual([description, expect.objectContaining(refused('23514', `${list.table}_description_check`))]);
    }
    const other = list.name === 'milestone' ? 'pending' : 'upcoming';
    expect(await insert({ status: other })).toMatchObject(refused('23514', `${list.table}_status_check`));
    expect(await insert({ title: 'a'.repeat(200), description: 'a'.repeat(3998) + '\nb' })).toEqual({ ok: true });
    for (const status of list.statuses) expect(await insert({ status })).toEqual({ ok: true });
    expect(await insert({ job_id: randomUUID() })).toMatchObject(refused('23503', `${list.table}_job_id_fkey`));
  });

  it.each(BOTH)('G3-03, 103: a %s row keeps its company, id, job and creator; removal is set once; nothing deletes it', async (_name, list) => {
    const { h: harness, w, jobId } = await scene();
    expect(SCHEMA_34[list.table].immutable).toEqual(['company_id', list.column, 'job_id', 'created_by', 'created_at']);
    const kept = await seedItem(harness, list, w.companyId, jobId, w.ceo.userId);
    const removed = await seedItem(harness, list, w.companyId, jobId, w.ceo.userId, { removedBy: w.ceo.userId });
    const set = (id: string, change: string) => `UPDATE operational.${list.table} SET ${change} WHERE ${list.column} = '${id}'`;
    for (const change of ['company_id = gen_random_uuid()', `job_id = '${w.jobs.active}'`, `created_by = '${w.pm1.userId}'`, 'created_at = now()', `${list.column} = gen_random_uuid()`]) {
      for (const role of ['ledger_app', 'owner'] as const) {
        expect([change, role, await by(harness, role, set(kept, change))]).toEqual([change, role, expect.objectContaining({ ok: false, code: '42501' })]);
      }
    }
    for (const change of ['removed_at = NULL, removed_by = NULL', 'removed_at = now()', `removed_by = '${w.pm1.userId}'`]) {
      for (const role of ['ledger_app', 'owner'] as const) {
        expect([change, role, await by(harness, role, set(removed, change))]).toEqual([change, role, expect.objectContaining({ ok: false, code: '42501' })]);
      }
    }
    expect(await asRole(harness, 'ledger_app', set(kept, `removed_at = now()`))).toMatchObject(refused('23514', `${list.table}_removed_check`));
    expect(await asRole(harness, 'ledger_app', set(kept, `removed_at = now(), removed_by = '${w.ceo.userId}'`))).toEqual({ ok: true });
    for (const role of ['ledger_app', 'owner'] as const) {
      expect(await by(harness, role, `DELETE FROM operational.${list.table} WHERE ${list.column} = '${kept}'`)).toMatchObject({ ok: false, code: '42501' });
      expect(await by(harness, role, `TRUNCATE operational.${list.table}`)).toMatchObject({ ok: false, code: '42501' });
    }
  });
});

const EVERY = [
  ...ROUTES.map((r) => ({ name: nameOf(r), method: r.method, path: r.path, roles: r.roles })),
  ...ROUTES_32.map((r) => ({ name: nameOf32(r), method: r.method, path: r.path, roles: r.roles })),
  ...[...ROUTES_33, ...ROUTES_34.map((r) => ({ ...r, roles: ['ceo', 'pm'] as const }))].map((r) => ({
    name: `${r.method.toUpperCase()} ${r.path}`, method: r.method, path: r.path, roles: r.roles as readonly Role[],
  })),
  { name: 'POST /limit-lifts', method: 'post' as const, path: '/limit-lifts', roles: ['ceo'] as readonly Role[] },
];

describe('G3-10, 22, 70 every route and its roles', () => {
  interface Layer { route?: { path: string; methods: Record<string, boolean> }; name?: string }

  it('G3-22: the routers hold exactly these routes', async () => {
    const { operationalModule } = await loadOperational();
    const anything = { ports: { get: () => ({}) } } as unknown as ModuleDeps;
    const found: string[] = [];
    expect(operationalModule.publicRoutes ?? []).toEqual([]);
    expect(Object.keys(operationalModule.portalRouters ?? {})).toEqual([]);
    for (const [prefix, build] of Object.entries(operationalModule.apiRouters ?? {})) {
      const stack = (build(anything) as unknown as { stack: Layer[] }).stack;
      expect(stack.filter((layer) => !layer.route && layer.name === 'router')).toEqual([]);
      // The one handler that is no route turns HEAD and OPTIONS away; another would answer outside this list.
      expect([prefix, stack.filter((layer) => !layer.route).length]).toEqual([prefix, 1]);
      for (const { route } of stack) {
        if (route === undefined) continue;
        for (const method of Object.keys(route.methods)) found.push(`${method.toUpperCase()} ${prefix}${route.path === '/' ? '' : route.path}`);
      }
    }
    expect(found.sort()).toEqual(EVERY.map((r) => r.name).sort());
  });

  // The rows of 3.1 to 3.3 send their routes good input; here every registered route, and the item routes with ids that are there.
  it('G3-10: a worker is shown no rate, classification or amount by any registered route', async () => {
    const { h: harness, g, w } = await rows.fresh();
    const { jobId } = await jobFor(harness, w);
    await seedJobRate(harness, w.companyId, jobId, w.worker1.userId, w.ceo.userId, MARKERS_32.specialRate);
    const answers: string[] = [];
    for (const path of [`/workers/me/jobs?from=${day(0)}&to=${day(30)}`, `/workers/me/jobs/${jobId}`, '/workers/me/shifts']) {
      const res = await call(g, 'get', path, w.tokens.worker1);
      expect([path, res.status]).toEqual([path, 200]);
      answers.push(JSON.stringify([res.body, res.headers]));
    }
    const look = async (method: Method, path: string, body?: unknown) => {
      const res = await call(g, method, path, w.tokens.worker1, method === 'get' ? undefined : body);
      answers.push(`${res.status} ${JSON.stringify(res.body)} ${JSON.stringify(res.headers)}`);
    };
    for (const r of EVERY) {
      const path = r.path.replace(/:[A-Za-z]+/g, () => randomUUID());
      await look(r.method, path, {});
      await look(r.method, `${path}?include=rate`, { rate: '1.00' });
    }
    for (const r of ROUTES_34) {
      const itemId = await seedItem(harness, r.list, w.companyId, jobId, w.ceo.userId);
      const path = r.path.replace(':jobId', jobId).replace(':itemId', itemId);
      await look(r.method, path, r.kind === 'create' ? itemBody(r.list) : r.kind === 'update' ? { title: 'x' } : undefined);
      await look(r.method, `${path}?include=rate`, { rate: '1.00' });
    }
    expect(answers).toHaveLength(3 + 2 * EVERY.length + 2 * ROUTES_34.length);
    expect(answers.filter((a) => /7391\.17|6283\.29|5529\.07|4471\.53|"rate|"classification|"paymentTerms|"value"/.test(a))).toEqual([]);
  });

  it('G3-70: every parameter of every route refuses `gate`, for a role the route lists and with a body it takes', async () => {
    const { h: harness, g, w } = await rows.fresh();
    const hand = await handBody(harness, w.worker1.userId);
    const end = await endBody(harness);
    const bodies = new Map<string, unknown>([
      ...ROUTES.map((r): [string, unknown] => [nameOf(r), r.body?.(w)]),
      ...ROUTES_32.map((r): [string, unknown] => [nameOf32(r), r.on(w).body]),
      ['POST /jobs/:jobId/shifts', hand],
      ['POST /jobs/:jobId/shifts/:shiftId/close', { endedAt: end.endedAt, breakMinutes: 0, reason: 'gate' }],
      ['POST /held-hours/:shiftId/accept', { reason: 'gate' }],
      ['POST /held-hours/:shiftId/decline', { reason: 'gate' }],
      ['POST /workers/me/shifts', await completedBody(harness, w.jobs.active)],
      ['POST /workers/me/shifts/:shiftId/end', end],
      ...ROUTES_34.filter((r) => r.kind === 'create' || r.kind === 'update').map((r): [string, unknown] => [
        `${r.method.toUpperCase()} ${r.path}`, r.kind === 'create' ? itemBody(r.list) : { title: 'x' },
      ]),
    ]);
    const wrong: unknown[] = [];
    let sent = 0;
    for (const r of EVERY) {
      const token = r.roles.includes('ceo') ? w.tokens.ceo : r.roles.includes('pm') ? w.tokens.pm1 : w.tokens.worker1;
      for (const param of r.path.match(/:\w+/g) ?? []) {
        const path = r.path.replace(/:\w+/g, (found) => (found === param ? 'gate' : randomUUID()));
        const res = await call(g, r.method, path, token, r.method === 'get' ? undefined : bodies.get(r.name));
        sent += 1;
        if (res.status !== 400) wrong.push([r.name, param, res.status]);
      }
    }
    expect(sent).toBeGreaterThan(40);
    expect(wrong).toEqual([]);
  });

  it.each(['ceo', 'pm', 'worker'] as const)('G3-70: a %s is 403 on every route their role is not listed on, and on no other', async (role) => {
    const { g, w } = await rows.fresh();
    const token = role === 'ceo' ? w.tokens.ceo : role === 'pm' ? w.tokens.pm1 : w.tokens.worker1;
    const wrong: unknown[] = [];
    for (const r of EVERY) {
      // Ids that name nothing: a listed role gets past the role check to a 400, 404 or an empty answer.
      const path = r.path.replace(/:[A-Za-z]+/g, () => randomUUID());
      const res = await call(g, r.method, path, token, r.method === 'get' ? undefined : {});
      const forbidden = res.status === 403;
      if (forbidden === r.roles.includes(role)) wrong.push([r.name, res.status, res.body?.error?.code]);
    }
    expect(wrong).toEqual([]);
  });
});

const AUDIT_NO_JOB = [
  'client_created', 'client_updated', 'client_status_changed', 'site_created', 'site_updated', 'site_status_changed', 'site_pm_reassigned', 'site_archived',
  'worker_created', 'worker_classification_changed', 'worker_rate_changed', 'worker_profile_updated', 'pm_profile_updated',
  'submission_limit_lifted',
];
const AUDIT_JOB = [
  'job_created', 'job_created_at_site', 'job_updated', 'job_scheduled', 'job_schedule_updated', 'job_reopened', 'job_worker_assigned', 'job_worker_removed',
  'job_pending_closure', 'job_cancelled', 'job_pm_reassigned', 'job_closed', 'job_closure_blocked', 'job_assignment_rate_changed',
  'scheduling_conflict_override', 'job_activated', 'shift_started', 'shift_ended_timesheet_created', 'shift_pm_closed', 'shift_recorded_manually',
  'job_milestone_changed', 'job_deliverable_changed', 'rate_requested', 'rate_request_approved', 'rate_request_declined', 'rate_request_withdrawn',
  'job_cancellation_requested', 'job_cancellation_approved', 'job_cancellation_declined', 'job_cancellation_withdrawn', 'late_hours_held',
  'late_hours_accepted', 'late_hours_declined', 'job_acknowledged_items',
];
const EVENTS_NO_JOB = ['ClientCreated', 'SiteCreated', 'SiteStatusChanged', 'SiteArchived'];
const EVENTS_JOB = [
  'JobCreated', 'JobActivated', 'JobPendingClosure', 'JobClosed', 'JobCancelled', 'WorkerAssignedToJob', 'WorkerRemovedFromJob',
  'SchedulingConflictDetected', 'SchedulingConflictOverridden', 'ShiftStarted', 'ShiftEnded',
];

describe('G3-66, 69 every type and event', () => {
  it('G3-66: the module registers exactly the types of section 8 and the fifteen events of section 7, each with its job flag', async () => {
    const { operationalModule } = await loadOperational();
    const pairs = (list: ReadonlyArray<{ type: string; jobRequired?: boolean }> | undefined) =>
      (list ?? []).map((r) => `${r.type} ${r.jobRequired === true}`).sort();
    const wanted = (none: string[], job: string[]) => [...none.map((t) => `${t} false`), ...job.map((t) => `${t} true`)].sort();
    expect(pairs(operationalModule.auditEntryTypes)).toEqual(wanted(AUDIT_NO_JOB, AUDIT_JOB));
    expect(pairs(operationalModule.producesEvents)).toEqual(wanted(EVENTS_NO_JOB, EVENTS_JOB));
    expect(EVENTS_NO_JOB.length + EVENTS_JOB.length).toBe(15);
  });

  it.each(['job_milestone_changed', 'job_deliverable_changed'])('G3-69: another module writing `%s` is refused', async (entryType) => {
    const { h: harness, w } = await rows.fresh();
    const runner = await operationalRunner(harness, [{ name: 'gate_probe', auditEntryTypes: [{ type: 'gate_probe_written', jobRequired: false }] }]);
    const write = (type: string) => (uow: UnitOfWork) =>
      uow.audit.append({ entryType: type, sourceObjectType: 'Gate', sourceObjectId: randomUUID(), jobId: w.jobs.active });
    await expect(runner.unit('gate_probe', w.ceo, write(entryType))).rejects.toThrow(/owned by module "operational"/);
    await expect(runner.unit('gate_probe', w.ceo, write('gate_probe_written'))).resolves.toEqual(expect.any(String));
  });
});
