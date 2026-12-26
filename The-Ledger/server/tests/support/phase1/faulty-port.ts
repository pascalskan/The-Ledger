/**
 * The faulty port (spec 9.1): wraps whatever module binds `platform.tenantStatus` so that `getStatus` and
 * `getStatusAndVersion` delegate to the real implementation unless the test has switched it to throw or to hold. Wrap the module list BEFORE it goes
 * to the harness; the wrapped module still provides the port, so no stub is added.
 */
import { bind, tenantStatusPort, type ModuleRegistration, type PortToken, type TenantStatusPort } from '../../../platform/index.ts';
import { deferred, type Deferred } from '../latch.ts';

export interface FaultyPort {
  /** How many times the platform asked for a status, by either method (G1-32, G1-36). */
  readonly calls: number;
  /** Every later call rejects with `error`. */
  failWith(error?: Error): void;
  /** Every later call waits until `release()`, then asks the real implementation. */
  hold(): { release(): void };
  /** Back to plain delegation; releases anything held. */
  pass(): void;
  wrap(modules: readonly ModuleRegistration[]): ModuleRegistration[];
}

export function createFaultyPort(): FaultyPort {
  let calls = 0;
  let failure: Error | undefined;
  let gate: Deferred<void> | undefined;
  const release = (): void => {
    gate?.resolve();
    gate = undefined;
  };
  /** Counts the call, then holds or fails it as the test has asked. */
  const enter = async (): Promise<void> => {
    calls += 1;
    if (gate !== undefined) await gate.promise;
    if (failure !== undefined) throw failure;
  };
  return {
    get calls() {
      return calls;
    },
    failWith(error = new Error('gate: the faulty port is switched to throw')) {
      failure = error;
    },
    hold() {
      release();
      gate = deferred<void>();
      return { release };
    },
    pass() {
      failure = undefined;
      release();
    },
    wrap(modules) {
      let wrapped = 0;
      const out = modules.map((module) => {
        if (!module.providesPorts?.some((b) => b.token.name === tenantStatusPort.name)) return module;
        const providesPorts = module.providesPorts.map((binding) => {
          if (binding.token.name !== tenantStatusPort.name) return binding;
          wrapped += 1;
          return bind(binding.token as PortToken<TenantStatusPort>, (deps) => {
            const real = binding.create(deps) as TenantStatusPort;
            return {
              async getStatus(uow) {
                await enter();
                return real.getStatus(uow);
              },
              async getStatusAndVersion(uow) {
                await enter();
                if (real.getStatusAndVersion === undefined) throw new Error('gate: the wrapped binding has no getStatusAndVersion');
                return real.getStatusAndVersion(uow);
              },
            };
          });
        });
        return { ...module, providesPorts };
      });
      if (wrapped === 0) throw new Error('gate: no module in the list provides platform.tenantStatus, so there is nothing to wrap');
      return out;
    },
  };
}
