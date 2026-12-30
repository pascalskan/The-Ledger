/** Phase 5 gate, part 5.5: the CEO's password and code (G5-64, 66, 67, 73; 4.15, D-51). */
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFinancialNormalizationModule } from '../../../modules/financial_normalization/index.ts';
import { ceoReentryPort, createIdentityModule } from '../../../modules/identity/index.ts';
import { createInventoryModule } from '../../../modules/inventory/index.ts';
import { modules as registered } from '../../../modules/registry.ts';
import type { ModuleDeps } from '../../../platform/index.ts';
import { createExecutionContext, toCompanyId, type ModuleRegistration } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { bounded } from '../../support/latch.ts';
import { forbidInLogs } from '../../support/log-capture.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { recordingEmail } from '../../support/phase2/email.ts';
import { client, expectError, start } from '../../support/phase2/http.ts';
import { identityApp } from '../../support/phase2/identity-app.ts';
import { passwordEngine } from '../../support/phase2/password-engine.ts';
import { identityArgs, ok } from '../../support/phase2/identity-script.ts';
import { holdThenCommit, LOCK_GUARD_AND_USER, seedRecoveryCodes } from '../../support/phase2/seed.ts';
import { attemptRow } from '../../support/phase2/state.ts';
import { fixtureCode } from '../../support/phase2/totp.ts';
import { call } from '../../support/phase3/api.ts';
import { realModules } from '../../support/phase4/intake.ts';
import { apiEnv } from '../../support/test-env.ts';
import { FIXTURE_PASSWORD } from '../../support/users.ts';
import { appModules, company5 } from '../../support/phase5/app.ts';
import { approvedRequest, asked } from '../../support/phase5/corrections.ts';
import {
  datedHours, download, exportBody, freshCode, payrollGate, sendExport, ukDay, type ExportBody, type PayGate,
} from '../../support/phase5/payroll.ts';
import type { World } from '../../support/phase5/world.ts';

const WRONG = 'Gate-payroll-wrong-9Zk';
forbidInLogs(WRONG);

let h: Harness;
let g: PayGate;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await payrollGate(h);
});
afterAll(async () => {
  await g?.worker.stop();
  g?.close();
  await h?.close();
});

/** Exactly this body: `sendExport` moves the clock on even when a code is given, which leaves that code two steps old. */
const post = (token: string, body: Record<string, unknown>) => call(g.gate, 'post', '/financial/payroll/exports', token, body);
let day = 40;
const entry = (w: World, token: string) =>
  datedHours(h, g, w, token, { startedAt: `${ukDay(-(day -= 1))}T09:00:00Z`, rate: '10.00', gross: '10.00' });
async function ready() {
  const made = await company5(h);
  const first = await entry(made.w, made.t.c2);
  return { ...made, first };
}
const wrongCode = () => String((Number(fixtureCode(g.clock.now())) + 500_000) % 1_000_000).padStart(6, '0');
const exportsOf = async (w: World) =>
  (await h.ownerQuery('SELECT 1 FROM financial.payroll_exports WHERE company_id = $1', [w.companyId])).rowCount;
const reentry = async (userId: string) =>
  (await h.ownerQuery<{ reentry_count: number }>('SELECT reentry_count FROM identity.credentials WHERE user_id = $1', [userId])).rows[0]!.reentry_count;
const codeFailures = async (userId: string) =>
  (await h.ownerQuery<{ n: number }>('SELECT cardinality(recent_failures) AS n FROM identity.authenticators WHERE user_id = $1', [userId])).rows[0]!.n;
const authenticator = (userId: string, set: string) =>
  h.ownerQuery(`UPDATE identity.authenticators SET ${set} WHERE user_id = $1`, [userId]);
const retryAfter = (res: Response) => expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);

/** An export whose password comparison is over and whose writing unit waits, while `change` is committed. */
async function meanwhile(userId: string, send: () => PromiseLike<Response>, sql: string, args: unknown[]): Promise<Response> {
  const latch = g.gate.engine.hold();
  let row: Awaited<ReturnType<typeof holdThenCommit>> | undefined;
  let answer: Promise<Response>;
  try {
    answer = start(send() as never);
    await bounded(latch.reached, undefined, 'the comparison');
    row = await holdThenCommit(h, LOCK_GUARD_AND_USER, [userId]);
    latch.release();
    await waitForLockWaiters(h, 1);
    await row.commit([sql, args]);
  } finally {
    latch.release();
    g.gate.engine.clear();
    await row?.release();
  }
  return answer;
}

describe('G5-64 the password and code of an export', () => {
  it('G5-64: (a) to (l) in order, and no marker password or code is kept anywhere', async () => {
    h.logs.clear();
    const { w, t, first } = await ready();
    const ceo = w.ceo.userId;
    const body = await exportBody(g, t.c1, ukDay(0));
    const codes: string[] = [];
    /** A new id unless given; the fixture password and a fresh code unless given; a key given as `undefined` is left out. */
    const send = (more: Record<string, unknown> = {}, of: ExportBody = body) => {
      const sent = { ...of, exportId: randomUUID(), currentPassword: FIXTURE_PASSWORD, ...('code' in more ? {} : { code: freshCode(g) }), ...more };
      if (typeof sent.code === 'string') codes.push(sent.code);
      return post(t.c1, sent);
    };

    expectError(await send({ currentPassword: undefined }), 'PASSWORD_REQUIRED');
    expectError(await send({ code: undefined }), 'CODE_REQUIRED');
    const good = fixtureCode(g.clock.now());
    for (let i = 0; i < 5; i += 1) expectError(await send({ currentPassword: WRONG, code: good }), 'PASSWORD_INCORRECT');
    expect(await reentry(ceo)).toBe(5);
    expect(await attemptRow(h, w.ceo.email)).toBeUndefined();
    // (c) the same step's code still signs C1 in: it was not spent.
    await g.gate.signIn(w.ceo);
    const blocked = await send();
    expectError(blocked, 'TOO_MANY_ATTEMPTS');
    retryAfter(blocked);
    await ok(identityArgs('clear-block', { company: w.companyId, user: ceo }));
    const [recovery] = await seedRecoveryCodes(h, w.ceo);
    expectError(await send({ code: recovery }), 'CODE_INCORRECT');
    expectError(await send({ code: wrongCode() }), 'CODE_INCORRECT');
    expect(await exportsOf(w)).toBe(0);

    // (f) what changes between the comparison and the writing unit, then a held account.
    const hash = (await h.ownerQuery<{ password_hash: string }>('SELECT password_hash FROM identity.credentials WHERE user_id = $1', [ceo])).rows[0]!.password_hash;
    const replaced = await g.gate.engine.hash('Gate-another-password-1');
    const setHash = 'UPDATE identity.credentials SET password_hash = $2 WHERE user_id = $1';
    expectError(await meanwhile(ceo, () => send(), setHash, [ceo, replaced]), 'PASSWORD_INCORRECT');
    await h.ownerQuery(setHash, [ceo, hash]);
    expectError(
      await meanwhile(ceo, () => send(), `UPDATE identity.authenticators SET confirmed_at = confirmed_at + interval '1 second' WHERE user_id = $1`, [ceo]),
      'CODE_REQUIRED',
    );
    await authenticator(ceo, `changes_held_until = now() + interval '1 hour'`);
    const held = freshCode(g);
    expectError(await send({ code: held }), 'RECOVERY_WAIT');
    await authenticator(ceo, `changes_held_until = now() - interval '1 second'`);
    expect(await exportsOf(w)).toBe(0);
    expect((await send({ code: held })).status).toBe(201);

    // (g) to (i): a stale total spends the code; a repeat asks for neither.
    await entry(w, t.c2);
    const next = await exportBody(g, t.c1, ukDay(0));
    const spent = freshCode(g);
    const stale = await send({ code: spent, grossValue: '999.00' }, next);
    expect([stale.status, stale.body.error?.code]).toEqual([409, 'RECORD_CHANGED']);
    expectError(await send({ code: spent }, next), 'CODE_INCORRECT');
    const made = await send({}, next);
    expect([made.status, made.body.error?.code]).toEqual([201, undefined]);
    const again = await post(t.c1, { ...next, exportId: made.body.data.exportId });
    expect([again.status, again.body.error?.code]).toEqual([200, undefined]);

    // (j) neither a correction's approval nor a download asks.
    const requestId = (await asked(g, t.c1, first.recordId, { workedSeconds: 7200, billableSeconds: 7200 })).requestId;
    await approvedRequest(g, t.c1, requestId, { exported: true });
    expect((await download(g, t.c1, made.body.data.exportId, 'contractor')).status).toBe(200);

    // (k) and (l): C1's codes are locked; sign-in failures on C2's address do not stop C2's export.
    await entry(w, t.c2);
    const last = await exportBody(g, t.c1, ukDay(0));
    for (let i = 0; i < 6 && (await codeFailures(ceo)) < 5; i += 1) expectError(await send({ code: wrongCode() }, last), 'CODE_INCORRECT');
    const locked = await send({}, last);
    expectError(locked, 'TWO_FACTOR_LOCKED');
    retryAfter(locked);
    for (let i = 0; i < 5; i += 1) expect((await g.gate.login(w.ceo2.email, WRONG)).status).toBe(401);
    const second = freshCode(g);
    codes.push(second);
    const theirs = await post(t.c2, { ...last, currentPassword: FIXTURE_PASSWORD, code: second });
    expect([theirs.status, theirs.body.error?.code]).toEqual([201, undefined]);

    const stored = await h.ownerQuery<{ found: string }>(
      `SELECT t.found FROM (
         SELECT a::text AS found FROM audit.audit_entries a WHERE company_id = $1
         UNION ALL SELECT o::text FROM intelligence.event_outbox o WHERE company_id = $1
         UNION ALL SELECT e::text FROM intelligence.event_log e WHERE company_id = $1
         UNION ALL SELECT x::text FROM financial.payroll_exports x WHERE company_id = $1
         UNION ALL SELECT p::text FROM financial.payroll_records p WHERE company_id = $1) AS t`, [w.companyId]);
    const rows = stored.rows.map((r) => r.found).join('\n');
    const logs = JSON.stringify(h.logs.lines());
    for (const text of [rows, logs]) {
      expect([text.includes(FIXTURE_PASSWORD), text.includes(WRONG), text.includes(recovery!)]).toEqual([false, false, false]);
      expect(codes.filter((c) => text.includes(`"${c}"`) || text.includes(`\\"${c}\\"`))).toEqual([]);
    }
  });
});

const answerOf = (res: Response) => [res.status, res.body?.error?.code, res.body?.error?.message];

const EXPECTED = {
  'wrong password': [403, 'PASSWORD_INCORRECT'], 'no code': [403, 'CODE_REQUIRED'], 'wrong code': [403, 'CODE_INCORRECT'],
  'five wrong passwords': [429, 'TOO_MANY_ATTEMPTS'], 'five wrong codes': [429, 'TWO_FACTOR_LOCKED'], 'the queue full': [503, 'SERVICE_BUSY'],
} as const;

describe('G5-73 the answers of an export are Identity’s', () => {
  it.each(Object.keys(EXPECTED) as Array<keyof typeof EXPECTED>)(
    'G5-73: %s: the status, code and sentence of a role change (Phase 2 4.12); no export', async (fault) => {
      const { w, t } = await ready();
      const body = await exportBody(g, t.c1, ukDay(0));
      h.logs.clear();
      const exporting = (proof: Record<string, unknown>) => post(t.c1, { ...body, ...proof });
      const changing = (proof: Record<string, unknown>) =>
        g.gate.post(`/users/${w.pm2.userId}/role`, { role: 'worker', ...proof }, { token: t.c2 });
      const given = (more: Record<string, unknown> = {}) => ({ currentPassword: FIXTURE_PASSWORD, code: freshCode(g), ...more });
      const pair = async (proof: () => Record<string, unknown>) => [await exporting(proof()), await changing(proof())] as const;

      let answers: readonly [Response, Response];
      if (fault === 'wrong password') answers = await pair(() => given({ currentPassword: WRONG }));
      else if (fault === 'no code') answers = await pair(() => given({ code: undefined }));
      else if (fault === 'wrong code') answers = await pair(() => given({ code: wrongCode() }));
      else if (fault === 'five wrong passwords') {
        for (let i = 0; i < 5; i += 1) await pair(() => given({ currentPassword: WRONG }));
        answers = await pair(() => given());
      } else if (fault === 'five wrong codes') {
        for (let i = 0; i < 5; i += 1) await pair(() => given({ code: wrongCode() }));
        answers = await pair(() => given());
      } else {
        // Every thread held and every place taken: 4 run, 40 wait, and one more is refused.
        // An app of its own with one thread: 40 wait behind the held one, and one more is refused.
        const engine = passwordEngine({ threads: 1, hashMs: 200 });
        const modules = await realModules({ usageCatalogue: undefined, requireUnfinishedAssets: true }, g.clock.now, true);
        const app = client(await identityApp(h, {
          clock: g.clock, engine,
          modules: () => [...modules, createInventoryModule({ consumeUsage: true }), createFinancialNormalizationModule()],
        }));
        const latch = engine.hold();
        const logins = Array.from({ length: 42 }, (_, i) => start(app.login(`gate-nobody-${i}-${randomUUID()}@example.test`, WRONG)));
        try {
          await bounded(Promise.race(logins), undefined, 'the first refusal');
          answers = [
            await call(app, 'post', '/financial/payroll/exports', t.c1, { ...body, ...given() }),
            await app.post(`/users/${w.pm2.userId}/role`, { role: 'worker', ...given() }, { token: t.c2 }),
          ];
        } finally {
          latch.release();
          engine.clear();
        }
        await bounded(Promise.all(logins), 30_000);
      }
      const [mine, theirs] = answers;
      expect(answerOf(mine)).toEqual(answerOf(theirs));
      expect([mine.status, mine.body.error.code]).toEqual(EXPECTED[fault]);
      // A full connection pool answers the same 503: only its log line tells it from the queue (as G2-33's guard).
      const pooled = h.logs.atLevel('ERROR').filter((l) => JSON.stringify(l).includes('PoolBusyError'));
      expect(pooled).toEqual([]);
      if (mine.status !== 403) {
        retryAfter(mine);
        retryAfter(theirs);
      }
      expect(await exportsOf(w)).toBe(0);
    }, 60_000);

  it('G5-73: what the port hands a caller holds no hash', async () => {
    let seen: unknown;
    const probe: ModuleRegistration = {
      name: 'gate_reentry_reader',
      requiresPorts: [ceoReentryPort],
      apiRouters: {
        '/__reentry': (deps) => {
          const port = deps.ports.get(ceoReentryPort);
          const router = Router();
          router.post('/proof', async (req, res, next) => {
            try {
              const prepared = await deps.runInTransaction(deps.contextOf(req), (uow) => port.prepare(uow));
              const proof = await prepared.compare(req, { ...req.body });
              seen = { prepared, proof };
              res.json({ data: {} });
            } catch (error) {
              next(error);
            }
          });
          return router;
        },
      },
    };
    const { w, t } = await ready();
    const modules = await realModules({ usageCatalogue: undefined, requireUnfinishedAssets: true }, g.clock.now, true);
    const app = await identityApp(h, {
      clock: g.clock,
      modules: () => [...modules, createInventoryModule({ consumeUsage: true }), createFinancialNormalizationModule(), probe],
    });
    const { default: request } = await import('supertest');
    const res = await request(app.app).post('/api/v1/__reentry/proof').set('Authorization', `Bearer ${t.c1}`)
      .send({ currentPassword: FIXTURE_PASSWORD, code: freshCode(g) });
    expect([res.status, res.body?.error?.code]).toEqual([200, undefined]);
    const { proof, prepared } = seen as { proof: object; prepared: object };
    expect([Object.getOwnPropertyNames(proof), Object.getOwnPropertySymbols(proof)]).toEqual([[], []]);
    expect(Object.keys(prepared)).toEqual(['compare']);
    expect(w.ceo.userId).toBeDefined();
  });
});

describe('G5-66 who may call the port', () => {
  it('G5-66: a PM and a CEO with causation are refused, the unit cannot commit, no attempt is counted; the worker starts', async () => {
    let taken: { deps: ModuleDeps; port: { prepare(uow: never): Promise<unknown>; confirm(uow: never, proof: object): Promise<void> } } | undefined;
    const probe: ModuleRegistration = {
      name: 'gate_reentry_caller',
      requiresPorts: [ceoReentryPort],
      apiRouters: {
        '/__reentry': (deps) => {
          taken = { deps, port: deps.ports.get(ceoReentryPort) as never };
          return Router();
        },
      },
    };
    const { w } = await ready();
    const modules = await realModules({ usageCatalogue: undefined, requireUnfinishedAssets: true }, g.clock.now, true);
    await identityApp(h, { modules: () => [...modules, createInventoryModule({ consumeUsage: true }), createFinancialNormalizationModule(), probe] });
    const companyId = toCompanyId(w.companyId);
    const contexts = {
      pm: createExecutionContext({ companyId, actor: { kind: 'user', userId: w.pm1.userId, role: 'pm' } }),
      // Only system work can carry causation: the CEO is the person who caused it.
      causedByCeo: createExecutionContext({
        companyId, actor: { kind: 'system', component: 'subscriber' }, causation: { eventId: randomUUID(), humanActorId: w.ceo.userId },
      }),
    };
    const before = [await reentry(w.pm1.userId), await reentry(w.ceo.userId)];
    for (const [label, context] of Object.entries(contexts)) {
      for (const method of ['prepare', 'confirm'] as const) {
        let refused: Error | undefined;
        const unit = taken!.deps.runInTransaction(context, async (uow) => {
          // Caught here, so that only the port's own mark on the unit can stop the commit.
          await (method === 'prepare' ? taken!.port.prepare(uow as never) : taken!.port.confirm(uow as never, {}))
            .catch((error: Error) => (refused = error));
        });
        await expect(unit, `${label} ${method}`).rejects.toThrow();
        expect([label, method, refused?.name]).toEqual([label, method, 'HumanActorRequiredError']);
      }
    }
    expect([await reentry(w.pm1.userId), await reentry(w.ceo.userId)]).toEqual(before);
    const worker = await h.createTestWorker({ modules: [...registered], emailTransport: recordingEmail().transport });
    await worker.stop();
  });
});

describe('G5-67 the port has a provider or nothing starts', () => {
  it('G5-67: with the option unset the API does not start, naming the port; the module requires it', async () => {
    expect((createFinancialNormalizationModule().requiresPorts ?? []).map((p) => p.name)).toContain('identity.ceoReentry');
    const modules = (await appModules()).map((m) =>
      m.name === 'identity' ? createIdentityModule({ requireArchivedWork: true, requireArchivedEquipment: true }) : m);
    await expect(h.buildApp({ env: apiEnv({ TENANT_STATUS_CACHE_MS: '0' }), modules, emailTransport: recordingEmail().transport }))
      .rejects.toThrow(/identity\.ceoReentry/);
  });

  it('G5-67: outside `identity`, only `operational` and `financial_normalization` import the token', () => {
    const root = fileURLToPath(new URL('../../../modules', import.meta.url));
    const importers = (readdirSync(root, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.ts') && !/\.test\.ts$/.test(f))
      .filter((f) => /\bceoReentryPort\b/.test(readFileSync(join(root, f), 'utf8')))
      .map((f) => f.split(/[\\/]/)[0]!);
    expect([...new Set(importers)].sort()).toEqual(['financial_normalization', 'identity', 'operational']);
  });
});
