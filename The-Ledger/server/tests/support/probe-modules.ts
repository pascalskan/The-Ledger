/**
 * Probe module registrations (spec 9.1: "probe routes in namespaces /__probe, /__alpha, /__beta; probe
 * subscribers; ... catalogue entries gate_test_probe and gate_test_job_probe (jobRequired) for audit, and
 * GateProbeRecorded and GateJobProbeRecorded (jobRequired) for events").
 *
 * Three modules, registered only in tests:
 *
 *   gate_probe  owns /__probe on both surfaces: the routes the token, logging and routing tests call.
 *   gate_alpha  owns /__alpha and the public route POST /__alpha/login (G0-48); owns the audit type
 *               gate_test_probe and the event GateProbeRecorded (G0-50); registers the probe subscribers
 *               gate_alpha.one and gate_alpha.two, whose behaviour each test sets with `kit.on(...)`.
 *   gate_beta   owns /__beta; owns gate_test_job_probe and GateJobProbeRecorded, both jobRequired (G0-50).
 *
 * The `__` namespace prefix is accepted by the platform only under Vitest (PM note on the platform review).
 * The kit keeps what the routes and subscribers saw (handler runs, subscriber calls), so a test can assert that
 * a handler never ran, or ran exactly once. A kit is shared by the API app and the worker of one test file.
 */
import { setTimeout as delay } from 'node:timers/promises';
import { sql } from 'drizzle-orm';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { probeState, uniqueProbe } from './gate-tables.ts';
import { bind, definePort } from '../../platform/testing/index.ts';
import { ForbiddenError, portalAuthorityPort, tenantStatusPort, userAuthorityPort } from '../../platform/index.ts';
import { GATE_PORTAL_SESSION_ID, GATE_SESSION_IDS, seededClientId } from './ids.ts';
import type { EventEnvelope, ExecutionContext, ModuleDeps, ModuleRegistration, UnitOfWork } from '../../platform/testing/index.ts';

/** The name of the stand-in module that binds `platform.tenantStatus` when nothing else does. */
export const TENANT_STATUS_STUB_MODULE = 'gate_tenant_stub';

const tenantStatusStub: ModuleRegistration = Object.freeze({
  name: TENANT_STATUS_STUB_MODULE,
  providesPorts: [
    bind(tenantStatusPort, () => ({
      getStatus: async () => 'active' as const,
      getStatusAndVersion: async () => ({ status: 'active' as const, lifecycleVersion: 1 }),
    })),
  ],
});

/** The name of the stand-in module that binds `platform.userAuthority` when nothing else does. */
export const USER_AUTHORITY_STUB_MODULE = 'gate_authority_stub';

/**
 * `platform.userAuthority` (Phase 2 §11.2). It keeps no state and cannot see the token: the role of a session comes
 * from the fixed `sid` the token factories use. A known session is live, its user `active`, and its lifecycle version
 * higher than any company's (an integer: `Infinity` would answer `500`). Any other session id is unknown.
 */
export const userAuthorityStub: ModuleRegistration = Object.freeze({
  name: USER_AUTHORITY_STUB_MODULE,
  providesPorts: [
    bind(userAuthorityPort, () => ({
      async check(_uow, _userId, sessionId) {
        const role = (['ceo', 'pm', 'worker'] as const).find((r) => GATE_SESSION_IDS[r] === sessionId);
        return role === undefined
          ? { status: 'active' as const, role: 'worker' as const, session: null }
          : { status: 'active' as const, role, session: { live: true, tenantLifecycleVersion: Number.MAX_SAFE_INTEGER } };
      },
      async lockAndConfirm(uow, roles) {
        const { actor, causation } = uow.context;
        if (actor.kind !== 'user' || causation !== null || !roles.includes(actor.role)) throw new ForbiddenError();
      },
    })),
  ],
});

/** The name of the stand-in module that binds `platform.portalAuthority` when nothing else does. */
export const PORTAL_AUTHORITY_STUB_MODULE = 'gate_portal_stub';

/**
 * `platform.portalAuthority` (PA6a-03). It keeps no state: every account is of `seededClientId(accountId)`, and only
 * the fixed portal session is live, at a lifecycle version higher than any company's. Any other session is unknown.
 */
export const portalAuthorityStub: ModuleRegistration = Object.freeze({
  name: PORTAL_AUTHORITY_STUB_MODULE,
  providesPorts: [
    bind(portalAuthorityPort, () => ({
      async check(_uow, accountId, sessionId) {
        return {
          clientId: seededClientId(accountId),
          session: sessionId === GATE_PORTAL_SESSION_ID ? { live: true, tenantLifecycleVersion: Number.MAX_SAFE_INTEGER } : null,
        };
      },
    })),
  ],
});

/**
 * The platform-owned stand-ins every registry the gate builds must include. It is the single hook for later phases:
 * when the platform requires a port or a module that the probe modules do not provide, its stub is added HERE and
 * every call site that builds registries or starts an entry point picks it up.
 *
 * Phase 1: `platform.tenantStatus` is answered `active` for any company. Phase 2: `platform.userAuthority` is
 * answered by `userAuthorityStub`. Phase 6a: `platform.portalAuthority` is answered by `portalAuthorityStub`. Each stub is added on its own, only when no module in the list provides a port of
 * that name (two providers, or two tokens of one name, is a RegistryError), so a test that registers the real module,
 * or its own binding, replaces it.
 */
export function withPlatformStubs(modules: readonly ModuleRegistration[]): ModuleRegistration[] {
  const provides = (port: { readonly name: string }) => modules.some((m) => m.providesPorts?.some((b) => b.token.name === port.name));
  return [
    ...modules,
    ...(provides(tenantStatusPort) ? [] : [tenantStatusStub]),
    ...(provides(userAuthorityPort) ? [] : [userAuthorityStub]),
    ...(provides(portalAuthorityPort) ? [] : [portalAuthorityStub]),
  ];
}

export const PROBE_MODULES = Object.freeze({ probe: 'gate_probe', alpha: 'gate_alpha', beta: 'gate_beta' });
/** The 300-character literal route of G0-29: `/api/v1/__probe` + this segment is exactly 300 characters. */
export const LONG_ROUTE_SEGMENT = `/${'l'.repeat(300 - '/api/v1/__probe/'.length)}`;
export const LONG_ROUTE_TEMPLATE = `/api/v1/__probe${LONG_ROUTE_SEGMENT}`;

export const PROBE_SUBSCRIBERS = Object.freeze({ one: 'gate_alpha.one', two: 'gate_alpha.two', job: 'gate_beta.job' });

/**
 * The probe ports (spec 9.1: "probe ports, one of them humanOnly"). Alpha, the requiring (lower) module, defines both
 * tokens; Beta, the implementing (higher) module, provides them. Both implementations write a `probe_state` row and
 * an audit entry of a type Beta owns (`gate_test_job_probe`, jobRequired), through the caller's unit.
 */
export interface ProbePort {
  write(uow: UnitOfWork, input: { id: string; jobId: string }): Promise<void>;
}
export const HUMAN_PORT = definePort<ProbePort>('gate_alpha.humanEffects', { humanOnly: true, roles: ['ceo', 'pm'] });
export const PLAIN_PORT = definePort<ProbePort>('gate_alpha.plainEffects');
export const PROBE_AUDIT_TYPES = Object.freeze({ plain: 'gate_test_probe', job: 'gate_test_job_probe' });
export const PROBE_EVENT_TYPES = Object.freeze({ plain: 'GateProbeRecorded', job: 'GateJobProbeRecorded' });

export type SubscriberHandler = (event: EventEnvelope, uow: UnitOfWork) => Promise<void> | void;
export type SubscriberShortName = 'one' | 'two' | 'job';

export interface SubscriberCall {
  readonly subscriber: string;
  readonly event: EventEnvelope;
  readonly context: ExecutionContext;
}

export interface ProbeKit {
  /** The three modules, in registration order. */
  readonly modules: ModuleRegistration[];
  /** Every call a probe subscriber received, in order. */
  readonly calls: SubscriberCall[];
  /** Contexts captured by `GET /__probe/capture`, with a promise that resolves when that response has closed. */
  readonly captured: Array<{ context: ExecutionContext; closed: Promise<void> }>;
  /** How many times each probe route handler ran (e.g. `context`, `echo`, `alpha-login`, `beta-x`). */
  readonly handlerRuns: Map<string, number>;
  /** Sets what subscriber `one` or `two` does after its call is recorded. Default: nothing. */
  on(subscriber: SubscriberShortName, handler: SubscriberHandler): void;
  /** Forgets calls and handler runs, and resets every subscriber to its default. */
  reset(): void;
  runs(name: string): number;
  callsOf(subscriber: string): SubscriberCall[];
  /**
   * The API-wired port implementations, as Alpha's router factory received them from `deps.ports.get`. Tests hand them
   * into closures that no module could (a subscriber's, a system unit's) to prove the wrapper refuses.
   */
  readonly ports: { human?: ProbePort; plain?: ProbePort };
  /**
   * Beta's public function: writes Beta's job-required audit entry and event through `uow`. With `adopt` it first
   * calls Beta's `deps.adopt(uow)` (R3-10); without, it uses the caller's unit as it is.
   */
  betaWrite(uow: UnitOfWork, input: { id: string; jobId?: string; adopt: boolean }): Promise<void>;
}

/** The JSON a context route returns: everything module code can see of a context. */
export function describeContext(context: ExecutionContext): Record<string, unknown> {
  return {
    companyId: context.companyId,
    actor: context.actor,
    causation: context.causation,
    ...(context.requestId === undefined ? {} : { requestId: context.requestId }),
  };
}

export function createProbeKit(): ProbeKit {
  const calls: SubscriberCall[] = [];
  const handlerRuns = new Map<string, number>();
  const captured: ProbeKit['captured'] = [];
  const handlers = new Map<SubscriberShortName, SubscriberHandler>();
  const ports: ProbeKit['ports'] = {};
  let betaDeps: ModuleDeps | undefined;
  const ran = (name: string): void => {
    handlerRuns.set(name, (handlerRuns.get(name) ?? 0) + 1);
  };

  const contextRoute = (deps: ModuleDeps) => (req: Request, res: Response): void => {
    ran('context');
    res.json(describeContext(deps.contextOf(req)));
  };

  const probeRouter = (deps: ModuleDeps): Router => {
    const router = Router();
    // G0-27(o): router-level middleware that throws for a marker path, so the request ends in a 500 without
    // matching any route.
    router.use((req, _res, next) => {
      if (req.path.startsWith('/MARK-')) throw new Error('the probe middleware refuses this path');
      next();
    });
    router.get('/context', contextRoute(deps));
    // G0-27(e): a body validated with Zod; the invalid enum value is the caller's marker.
    router.post('/validate', (req, res) => {
      ran('validate');
      z.object({ kind: z.enum(['alpha', 'beta']) }).parse(req.body);
      res.json({ ok: true });
    });
    // G0-27(g): the marker goes into a failing query, SELECT $1::uuid -> 22P02, whose message quotes the value.
    router.post('/bad-query', async (req, res) => {
      ran('bad-query');
      const value = (req.body as { value: string }).value;
      await deps.runInTransaction(deps.contextOf(req), (uow) => uow.tx.execute(sql`SELECT ${value}::uuid`));
      res.json({});
    });
    // G0-27(h): a failing Drizzle insert with the marker as a bound parameter.
    router.post('/bad-insert', async (req, res) => {
      ran('bad-insert');
      const value = (req.body as { value: string }).value;
      const ctx = deps.contextOf(req);
      await deps.runInTransaction(ctx, (uow) => uow.tx.insert(probeState).values({ id: value, companyId: ctx.companyId }));
      res.json({});
    });
    // G0-27(i): reads a marker-bearing body, then fails with an unrelated message.
    router.post('/throws', (req) => {
      ran('throws');
      void req.body;
      throw new Error('internal');
    });
    // G0-27(k): inserts the marker twice into unique_probe (23505, whose `detail` quotes it) and logs the errors
    // under the key `failure` (not `err`) and nested as { context: { errors: [e] } } - for the raw driver error and
    // for a Drizzle-style query error that also carries the marker as a bound parameter (R3-13).
    router.post('/log-23505', async (req, res) => {
      ran('log-23505');
      const value = (req.body as { value: string }).value;
      const ctx = deps.contextOf(req);
      const raw = (): Promise<unknown> =>
        deps.runInTransaction(ctx, (uow) => uow.tx.execute(sql`INSERT INTO gate_test.unique_probe (value) VALUES (${value})`));
      await raw(); // the first insert succeeds
      const duplicate = await raw().catch((e: unknown) => e);
      const viaBuilder = await deps.runInTransaction(ctx, (uow) => uow.tx.insert(uniqueProbe).values({ value })).catch((e: unknown) => e);
      const queryError = Object.assign(new Error('Failed query: insert into "gate_test"."unique_probe" ("value") values ($1)'), {
        query: 'insert into "gate_test"."unique_probe" ("value") values ($1)',
        params: [value],
        cause: duplicate,
      });
      for (const e of [duplicate, viaBuilder, queryError]) {
        deps.logger.error({ failure: e }, 'logged under failure');
        deps.logger.error({ context: { errors: [e] } }, 'logged nested');
      }
      res.json({ logged: 6 });
    });
    // G0-27(n): a matched route with a path parameter that is not a UUID.
    router.get('/items/:id', (req, res) => {
      ran('items');
      res.json({ id: z.string().uuid().parse(req.params.id) });
    });
    // G0-29: a route that writes its own log line, and one whose literal path is 300 characters long.
    router.get('/logs', (req, res) => {
      ran('logs');
      deps.logger.info({ probe: 'own-line' }, 'probe own line');
      res.json({ requestId: res.getHeader('X-Request-Id') });
      void req;
    });
    router.get(LONG_ROUTE_SEGMENT, (_req, res) => {
      ran('long');
      res.json({ long: true });
    });
    // G0-48(e): the context is read after the request's async scope has been left, through contextOf(req) only.
    router.get('/deferred-context', async (req, res) => {
      ran('deferred-context');
      await delay(0);
      res.json(describeContext(deps.contextOf(req)));
    });
    // G0-46: runs one query through the unit of work and reports who the database says it is.
    router.get('/db', async (req, res) => {
      ran('db');
      const result = await deps.runInTransaction(deps.contextOf(req), (uow) =>
        uow.tx.execute(sql`SELECT current_user::text AS current_user, current_database()::text AS current_database`),
      );
      res.json(result.rows[0]);
    });
    // G0-08(e): keeps the request's context, to be used after the response has finished.
    router.get('/capture', (req, res) => {
      ran('capture');
      const context = deps.contextOf(req);
      // Registered after the platform's own listeners, so by the time this resolves the context is expired.
      const closed = new Promise<void>((resolve) => res.once('close', resolve));
      captured.push({ context, closed });
      res.json(describeContext(context));
    });
    router.post('/echo', (req, res) => {
      ran('echo');
      res.json(req.body ?? null);
    });
    return router;
  };

  const alphaRouter = (deps: ModuleDeps): Router => {
    ports.human = deps.ports.get(HUMAN_PORT);
    ports.plain = deps.ports.get(PLAIN_PORT);
    const router = Router();
    // Router-level middleware: must never run on another module's paths (G0-48(a)).
    router.use((_req, res, next) => {
      res.setHeader('X-Alpha', '1');
      next();
    });
    router.get('/ping', (_req, res) => {
      ran('alpha-ping');
      res.json({ alpha: true });
    });
    // G0-18: a human commits an audit entry and the first event of a chain through a probe route.
    // G0-41: a correct wiring hands the requiring module the implementation; a human's request writes through it.
    router.post('/port', async (req, res) => {
      ran('alpha-port');
      const body = req.body as { id: string; jobId: string };
      await deps.runInTransaction(deps.contextOf(req), (uow) => ports.human!.write(uow, body));
      res.json({ ok: true });
    });
    router.post('/commit', async (req, res) => {
      ran('alpha-commit');
      const id = (req.body as { id: string }).id;
      const eventId = await deps.runInTransaction(deps.contextOf(req), async (uow) => {
        await uow.audit.append({ entryType: PROBE_AUDIT_TYPES.plain, sourceObjectType: 'probe', sourceObjectId: id });
        return uow.events.record({ eventType: PROBE_EVENT_TYPES.plain, sourceObjectType: 'probe', sourceObjectId: id, payload: { step: 1 } });
      });
      res.json({ eventId });
    });
    return router;
  };

  const betaRouter = (deps: ModuleDeps): Router => {
    betaDeps = deps;
    const router = Router();
    router.get('/x', (_req, res) => {
      ran('beta-x');
      res.json({ beta: true });
    });
    return router;
  };

  const portImplementation = (): ProbePort => ({
    async write(uow, input) {
      await uow.tx.execute(sql`INSERT INTO gate_test.probe_state (id, company_id, value) VALUES (${input.id}, ${uow.context.companyId}, 'port')`);
      await uow.audit.append({ entryType: PROBE_AUDIT_TYPES.job, sourceObjectType: 'probe', sourceObjectId: input.id, jobId: input.jobId });
    },
  });

  const subscriber = (short: SubscriberShortName) => ({
    name: PROBE_SUBSCRIBERS[short],
    eventTypes: [short === 'job' ? PROBE_EVENT_TYPES.job : PROBE_EVENT_TYPES.plain] as readonly string[],
    tenantStatusPolicy: 'any' as const,
    async handle(event: EventEnvelope, uow: UnitOfWork): Promise<void> {
      calls.push({ subscriber: PROBE_SUBSCRIBERS[short], event, context: uow.context });
      await handlers.get(short)?.(event, uow);
    },
  });

  const modules: ModuleRegistration[] = [
    {
      name: PROBE_MODULES.probe,
      apiRouters: { '/__probe': probeRouter },
      portalRouters: { '/__probe': (deps) => {
        const router = Router();
        router.get('/context', contextRoute(deps));
        return router;
      } },
    },
    {
      name: PROBE_MODULES.alpha,
      apiRouters: { '/__alpha': alphaRouter },
      publicRoutes: [
        {
          surface: 'api',
          method: 'POST',
          path: '/__alpha/login',
          handler: (deps) => (req, res) => {
            ran('alpha-login');
            // G0-48(d): the public handler asks for a context it cannot have.
            if (req.query.mode === 'context') {
              res.json(describeContext(deps.contextOf(req)));
              return;
            }
            res.json({ public: true });
          },
        },
      ],
      auditEntryTypes: [{ type: PROBE_AUDIT_TYPES.plain, jobRequired: false }],
      producesEvents: [{ type: PROBE_EVENT_TYPES.plain, jobRequired: false }],
      requiresPorts: [HUMAN_PORT, PLAIN_PORT],
      subscribers: () => [subscriber('one'), subscriber('two')],
    },
    {
      name: PROBE_MODULES.beta,
      apiRouters: { '/__beta': betaRouter },
      auditEntryTypes: [{ type: PROBE_AUDIT_TYPES.job, jobRequired: true }],
      producesEvents: [{ type: PROBE_EVENT_TYPES.job, jobRequired: true }],
      providesPorts: [bind(HUMAN_PORT, () => portImplementation()), bind(PLAIN_PORT, () => portImplementation())],
      subscribers: () => [subscriber('job')],
    },
  ];

  return {
    modules,
    calls,
    captured,
    handlerRuns,
    on: (short, handler) => {
      handlers.set(short, handler);
    },
    reset: () => {
      calls.length = 0;
      captured.length = 0;
      handlerRuns.clear();
      handlers.clear();
    },
    runs: (name) => handlerRuns.get(name) ?? 0,
    callsOf: (name) => calls.filter((c) => c.subscriber === name),
    ports,
    async betaWrite(uow, input) {
      if (betaDeps === undefined) throw new Error('gate: Beta has not been built yet');
      const view = input.adopt ? betaDeps.adopt(uow) : uow;
      await view.audit.append({ entryType: PROBE_AUDIT_TYPES.job, sourceObjectType: 'probe', sourceObjectId: input.id, ...(input.jobId === undefined ? {} : { jobId: input.jobId }) });
      await view.events.record({ eventType: PROBE_EVENT_TYPES.job, sourceObjectType: 'probe', sourceObjectId: input.id, payload: { n: 1 }, ...(input.jobId === undefined ? {} : { jobId: input.jobId }) });
    },
  };
}
