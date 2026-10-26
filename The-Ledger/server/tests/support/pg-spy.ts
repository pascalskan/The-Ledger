/**
 * Records every construction of a `pg.Pool` and a `pg.Client` (G0-37, G0-39, G0-51: "no pool or client is
 * constructed", "the Pool constructor receives ..."). `vi.spyOn` on a class loses its prototype, so the
 * constructors are replaced by subclasses that record their first argument and then behave exactly as before.
 * Always call `restore()` (in `finally` or `afterEach`).
 */
import pg from 'pg';

export interface PgSpy {
  /** The first argument of every `new pg.Pool(...)` since the spy was installed. */
  readonly poolCalls: unknown[];
  readonly clientCalls: unknown[];
  restore(): void;
}

export function spyOnPgConstructors(): PgSpy {
  const OriginalPool = pg.Pool;
  const OriginalClient = pg.Client;
  const poolCalls: unknown[] = [];
  const clientCalls: unknown[] = [];
  class SpyPool extends OriginalPool {
    constructor(options?: pg.PoolConfig) {
      poolCalls.push(options);
      super(options);
    }
  }
  class SpyClient extends OriginalClient {
    constructor(options?: string | pg.ClientConfig) {
      clientCalls.push(options);
      super(options as pg.ClientConfig);
    }
  }
  (pg as unknown as { Pool: unknown }).Pool = SpyPool;
  (pg as unknown as { Client: unknown }).Client = SpyClient;
  return {
    poolCalls,
    clientCalls,
    restore() {
      (pg as unknown as { Pool: unknown }).Pool = OriginalPool;
      (pg as unknown as { Client: unknown }).Client = OriginalClient;
    },
  };
}
