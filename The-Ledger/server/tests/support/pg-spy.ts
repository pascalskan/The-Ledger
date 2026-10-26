/**
 * Records every construction of a `pg.Pool` and a `pg.Client` (G0-37, G0-39, G0-51: "no pool or client is
 * constructed", "the Pool constructor receives ..."). `vi.spyOn` on a class loses its prototype, so the
 * constructors are replaced by subclasses that record their first argument and then behave exactly as before.
 * Always call `restore()` (in `finally` or `afterEach`).
 */
import net from 'node:net';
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

/** Records connections opened to one TCP port (the database's), by wrapping `net.Socket.prototype.connect`. */
export function watchPort(port: number): { connections: unknown[][]; restore(): void } {
  const proto = net.Socket.prototype;
  const original = proto.connect;
  const connections: unknown[][] = [];
  proto.connect = function (this: net.Socket, ...args: unknown[]) {
    const first = args[0] as { port?: number } | number | undefined;
    const target = typeof first === 'object' && first !== null ? first.port : first;
    if (target === port) connections.push(args);
    return (original as (...a: unknown[]) => net.Socket).apply(this, args);
  } as typeof proto.connect;
  return {
    connections,
    restore() {
      proto.connect = original;
    },
  };
}
