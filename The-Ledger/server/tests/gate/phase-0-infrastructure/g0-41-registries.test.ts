/**
 * G0-41 - registries fail at start-up, not at run time (PS-15, PS-16; R2-04, R2-16, R2-B2).
 * Spec: docs/backend/phases/PHASE-0-infrastructure.md 9.11 (G0-41), 4.8, 4.9, 9.12.
 *
 * Each case builds the registries of a deliberately broken module list. Every problem must be a `RegistryError`
 * raised by `buildRegistries`, naming the subscriber, port, namespace, route or type, before anything listens or
 * claims. Checks that concern what only one process builds (subscribers are built only by the worker; routers and
 * public routes only by the API) are asserted for the process that builds them, and the other process is shown to
 * build fine, because the specification says the API never calls the subscriber factories (4.8).
 */
import { Router } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  RegistryError,
  bind,
  buildRegistries,
  createLogger,
  definePort,
  startApi,
  startWorker,
  type ModuleDeps,
  type ModuleRegistration,
  type PortToken,
  type Subscriber,
} from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { createLogCapture } from '../../support/log-capture.ts';
import { withPlatformStubs } from '../../support/probe-modules.ts';
import { commitEvent, drainOutbox, outboxRow } from '../../support/outbox-helpers.ts';
import { watchPort } from '../../support/pg-spy.ts';
import { apiEnv, testUrls, urlParts, workerEnv } from '../../support/test-env.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

type ProcessKind = 'api' | 'worker';
const noRouter = (): Router => Router();
const evt = (...types: string[]) => types.map((type) => ({ type, jobRequired: false }));
const sub = (name: string, eventTypes: readonly string[]): Subscriber => ({ name, eventTypes, tenantStatusPolicy: 'any', async handle() {} });
const mod = (name: string, extra: Partial<ModuleRegistration> = {}): ModuleRegistration => ({ name, ...extra });
const port = <T>(name: string, options?: { humanOnly?: boolean }): PortToken<T> => definePort<T>(name, options);
const provides = (token: PortToken<unknown>, create: (deps: ModuleDeps) => unknown = () => ({})) => bind(token, create as never);

function build(modules: readonly ModuleRegistration[], process: ProcessKind) {
  return buildRegistries({
    modules: withPlatformStubs(modules),
    process,
    pool: process === 'api' ? h.pools.app : h.pools.worker,
    logger: h.logger,
    nodeEnv: 'test',
  });
}

function failure(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

interface Case {
  id: string;
  description: string;
  /** Built fresh for each build, so a token or a closure is not shared between the two processes. */
  modules: () => ModuleRegistration[];
  /** The processes whose build must fail; any other process must build. */
  fails: ProcessKind[];
  /** What the RegistryError message must name. */
  names: string[];
}

const BOTH: ProcessKind[] = ['api', 'worker'];

const cases: Case[] = [
  {
    id: 'G0-41(a)',
    description: 'two subscribers with the same name',
    modules: () => [mod('gate_one', { producesEvents: evt('GateEvtOne'), subscribers: () => [sub('gate_one.dup', ['GateEvtOne']), sub('gate_one.dup', ['GateEvtOne'])] })],
    fails: ['worker'],
    names: ['gate_one.dup'],
  },
  {
    id: 'G0-41(b)',
    description: 'a subscriber with no event types',
    modules: () => [mod('gate_one', { producesEvents: evt('GateEvtOne'), subscribers: () => [sub('gate_one.empty', [])] })],
    fails: ['worker'],
    names: ['gate_one.empty'],
  },
  {
    id: 'G0-41(c)',
    description: 'a requiresPorts with no provider',
    modules: () => [mod('gate_one', { requiresPorts: [port('gate_one.missing')] })],
    fails: BOTH,
    names: ['gate_one.missing'],
  },
  {
    id: 'G0-41(d)',
    description: 'two providers for one port',
    modules: () => {
      const token = port('gate_one.shared');
      return [mod('gate_one', { requiresPorts: [token] }), mod('gate_two', { providesPorts: [provides(token)] }), mod('gate_three', { providesPorts: [provides(token)] })];
    },
    fails: BOTH,
    names: ['gate_one.shared', 'gate_two', 'gate_three'],
  },
  {
    id: 'G0-41(e)',
    description: 'a provider for a port no module requires',
    modules: () => [mod('gate_two', { providesPorts: [provides(port('gate_two.unused'))] })],
    fails: BOTH,
    names: ['gate_two.unused', 'gate_two'],
  },
  {
    id: 'G0-41(f)',
    description: "a provider's create calling deps.ports.get",
    modules: () => {
      const token = port('gate_one.early');
      return [mod('gate_one', { requiresPorts: [token] }), mod('gate_two', { providesPorts: [provides(token, (deps) => ({ x: deps.ports.get(token) }))] })];
    },
    fails: BOTH,
    names: ['gate_one.early'],
  },
  {
    id: 'G0-41(g)',
    description: 'a module calling deps.ports.get for a token missing from its requiresPorts',
    modules: () => {
      const own = port('gate_one.own');
      const other = port('gate_one.other');
      return [
        mod('gate_one', {
          requiresPorts: [own],
          apiRouters: { '/__g': (deps) => { deps.ports.get(other); return noRouter(); } },
          producesEvents: evt('GateEvtOne'),
          subscribers: (deps) => { deps.ports.get(other); return [sub('gate_one.s', ['GateEvtOne'])]; },
        }),
        mod('gate_two', { requiresPorts: [other], providesPorts: [provides(own)] }),
        mod('gate_three', { providesPorts: [provides(other)] }),
      ];
    },
    fails: BOTH,
    names: ['gate_one.other', 'gate_one'],
  },
  {
    id: 'G0-41(j)',
    description: 'one namespace claimed by two modules',
    modules: () => [mod('gate_one', { apiRouters: { '/__same': noRouter } }), mod('gate_two', { apiRouters: { '/__same': noRouter } })],
    fails: BOTH,
    names: ['/__same', 'gate_one', 'gate_two'],
  },
  {
    id: 'G0-41(k)',
    description: 'a namespace /jobs/x (more than one segment)',
    modules: () => [mod('gate_one', { apiRouters: { '/jobs/x': noRouter } })],
    fails: BOTH,
    names: ['/jobs/x'],
  },
  {
    id: 'G0-41(l)',
    description: "a public route outside its module's namespaces",
    modules: () => [
      mod('gate_one', {
        apiRouters: { '/__ns': noRouter },
        publicRoutes: [{ surface: 'api', method: 'POST', path: '/__elsewhere/login', handler: () => () => undefined }],
      }),
    ],
    fails: BOTH,
    names: ['/__elsewhere/login'],
  },
  {
    id: 'G0-41(m)',
    description: 'two public routes with the same surface, method and path',
    modules: () => {
      const route = { surface: 'api', method: 'POST', path: '/__ns/login', handler: () => () => undefined } as const;
      return [mod('gate_one', { apiRouters: { '/__ns': noRouter }, publicRoutes: [route, route] })];
    },
    fails: BOTH,
    names: ['/__ns/login'],
  },
  {
    id: 'G0-41(n)',
    description: 'a subscriber to an unregistered event type',
    modules: () => [mod('gate_one', { subscribers: () => [sub('gate_one.lost', ['GateNowhere'])] })],
    fails: ['worker'],
    names: ['gate_one.lost', 'GateNowhere'],
  },
  {
    id: 'G0-41(o)',
    description: 'one audit entry type registered by two modules',
    modules: () => [
      mod('gate_one', { auditEntryTypes: [{ type: 'gate_dup_type', jobRequired: false }] }),
      mod('gate_two', { auditEntryTypes: [{ type: 'gate_dup_type', jobRequired: false }] }),
    ],
    fails: BOTH,
    names: ['gate_dup_type', 'gate_one', 'gate_two'],
  },
  {
    id: 'G0-41(p)',
    description: 'a subscriber factory, in the worker, calling deps.ports.get for a humanOnly token',
    modules: () => {
      const token = port('gate_one.humanOnlyPort', { humanOnly: true });
      return [
        mod('gate_one', { requiresPorts: [token], producesEvents: evt('GateEvtOne'), subscribers: (deps) => { deps.ports.get(token); return [sub('gate_one.s', ['GateEvtOne'])]; } }),
        mod('gate_two', { providesPorts: [provides(token)] }),
      ];
    },
    fails: ['worker'],
    names: ['gate_one.humanOnlyPort'],
  },
];

describe('G0-41 registries fail at build time, naming what is wrong', () => {
  for (const c of cases) {
    for (const processKind of BOTH) {
      const shouldFail = c.fails.includes(processKind);
      it(`${c.id}: ${c.description} -> ${processKind} ${shouldFail ? 'throws RegistryError' : 'builds (it never builds this part)'}`, () => {
        const error = failure(() => build(c.modules(), processKind));
        if (shouldFail) {
          expect(error, `${c.id} did not throw in the ${processKind}`).toBeInstanceOf(RegistryError);
          for (const name of c.names) expect((error as Error).message, `${c.id}: the message should name ${name}`).toContain(name);
        } else {
          expect(error, `${c.id} threw in the ${processKind}: ${(error as Error | undefined)?.message}`).toBeUndefined();
        }
      });
    }
  }

  it('G0-41(h): Ports.get called after start-up throws', () => {
    for (const processKind of BOTH) {
      const token = port('gate_one.late');
      let captured: ModuleDeps | undefined;
      const modules = [
        mod('gate_one', {
          requiresPorts: [token],
          apiRouters: { '/__h': (deps) => { captured = deps; return noRouter(); } },
          producesEvents: evt('GateEvtOne'),
          subscribers: (deps) => { captured = deps; return [sub('gate_one.s', ['GateEvtOne'])]; },
        }),
        mod('gate_two', { providesPorts: [provides(token)] }),
      ];
      build(modules, processKind);
      expect(captured, `${processKind}: no factory ran`).toBeDefined();
      const error = failure(() => captured!.ports.get(token));
      expect(error, `${processKind}: Ports.get worked after start-up`).toBeInstanceOf(RegistryError);
      expect((error as Error).message).toContain('gate_one.late');
    }
  });

  it('G0-41(control): the probe modules (a correct wiring, with two ports) build in both processes', () => {
    for (const processKind of BOTH) {
      const registries = build(h.kit.modules, processKind);
      expect(registries.process).toBe(processKind);
    }
  });
});

describe('G0-41(i) both process entry sequences stop on a registry error before they listen or claim', () => {
  // Case (c): a port nobody provides. The API runs in FULL mode: frontend-only mode never reads the registry.
  const missingPort = () => withPlatformStubs([mod('gate_one', { requiresPorts: [port('gate_one.missing')] })]);

  it('G0-41(i): startApi exits 1 with one FATAL line naming the port, and does not listen', async () => {
    const capture = createLogCapture();
    const logger = createLogger({ service: 'api', level: 'debug', destination: capture.destination });
    const exits: number[] = [];
    const running = await startApi({ modules: missingPort(), env: apiEnv(), loadOptions: { loadDotEnv: false }, exit: (code) => void exits.push(code), logger, port: 0 });
    try {
      expect(running, 'the API started').toBeUndefined();
      expect(exits).toEqual([1]);
      const fatal = capture.atLevel('FATAL');
      expect(fatal).toHaveLength(1);
      // The FATAL line must NAME this port; it need not be the only one (a later platform-required port may be unbound too).
      expect(JSON.stringify(fatal[0])).toContain('gate_one.missing');
      expect(capture.withMessage('serving')).toEqual([]); // never reached the listening step
    } finally {
      await running?.close();
    }
  });

  it('G0-41(i): startWorker exits 1 with one FATAL line naming the port, and claims nothing', async () => {
    await drainOutbox(h);
    const { eventId } = await commitEvent(h); // a due event the worker would claim if it started
    const capture = createLogCapture();
    const logger = createLogger({ service: 'worker', level: 'debug', destination: capture.destination });
    const exits: number[] = [];
    // A short poll interval, so a wrongly started loop would have claimed within a few milliseconds.
    const sockets = watchPort(urlParts(testUrls().worker).port);
    const running = await startWorker({ modules: missingPort(), env: { ...workerEnv(), OUTBOX_POLL_INTERVAL_MS: '5' }, loadOptions: { loadDotEnv: false }, exit: (code) => void exits.push(code), logger, handleSignals: false });
    try {
      expect(running, 'the worker started').toBeUndefined();
      expect(exits).toEqual([1]);
      const fatal = capture.atLevel('FATAL');
      expect(fatal).toHaveLength(1);
      // The FATAL line must NAME this port; it need not be the only one (a later platform-required port may be unbound too).
      expect(JSON.stringify(fatal[0])).toContain('gate_one.missing');
      expect(capture.withMessage('worker started')).toEqual([]);
      // Primary: no connection to the database was opened by the failed start (it never reached a claim, which needs one).
      expect(sockets.connections, 'the worker opened a database connection').toEqual([]);
      // Secondary: after a few turns of the event loop the due event is still unclaimed.
      for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve));
      expect(sockets.connections).toEqual([]);
      expect(await outboxRow(h, eventId)).toMatchObject({ status: 'pending', locked_by: null });
    } finally {
      sockets.restore();
      await running?.stop();
      await drainOutbox(h);
    }
  });
});
