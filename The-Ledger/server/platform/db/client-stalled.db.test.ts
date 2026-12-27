import { randomUUID } from "node:crypto";
import net from "node:net";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createSystemContext } from "../system";
import { createLogger } from "../logging/logger";
import { createOwnerPool, createRuntimePool, testDatabase } from "../testing";
import { CLIENT_QUERY_TIMEOUT_MS, MAX_TIMEOUT_MS, READ_TIMEOUT_MESSAGE, type DbPool } from "./client";
import { createUnitOfWorkRunner } from "./unit-of-work";

// A database socket that dies silently: a proxy between the pool and the server stops passing
// bytes, and nothing closes. Without a client-side limit a statement would wait for ever.

const LIMIT_MS = 700;

/** A TCP proxy to the test database whose open connections can be made to go quiet. */
function stallingProxy(host: string, port: number) {
  const links: { stalled: boolean; closed: boolean }[] = [];
  const sockets: net.Socket[] = [];
  let stallOn: string | undefined;
  const server = net.createServer((client) => {
    const link = { stalled: false, closed: false };
    links.push(link);
    const upstream = net.connect(port, host);
    sockets.push(client, upstream);
    client.on("data", (chunk) => {
      if (stallOn !== undefined && chunk.includes(stallOn)) {
        link.stalled = true;
        stallOn = undefined;
      }
      if (!link.stalled) upstream.write(chunk);
    });
    upstream.on("data", (chunk) => void (link.stalled || client.write(chunk)));
    client.on("close", () => {
      link.closed = true;
      upstream.destroy();
    });
    client.on("error", () => undefined);
    upstream.on("error", () => undefined);
  });
  return {
    links,
    /** The connection that next sends `text` goes quiet, from that message on. */
    stallAt: (text: string) => void (stallOn = text),
    listen: () =>
      new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as net.AddressInfo).port))),
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

const logger = createLogger({ service: "api", level: "fatal" });
let proxy: ReturnType<typeof stallingProxy>;
let proxied: ReturnType<typeof testDatabase>["app"];
let pool: DbPool;

beforeAll(async () => {
  const { app } = testDatabase();
  proxy = stallingProxy(app.host, app.port);
  proxied = { ...app, host: "127.0.0.1", port: await proxy.listen() };
});
afterEach(async () => {
  await pool.end();
  proxy.links.length = 0;
  vi.restoreAllMocks();
});
afterAll(async () => {
  await proxy.close();
});

/** One connection, so that whatever runs next shows whether the dead one was given back. */
const open = () => {
  pool = createRuntimePool({ settings: proxied, logger, expectedRole: "ledger_app", max: 1, queryTimeoutMs: LIMIT_MS });
  return pool;
};
const select = (text: string) => open().withClient((c) => c.query(text));
const again = () => pool.withClient(async (c) => (await c.query("SELECT 1 AS one")).rows[0]);

describe("a server that stops answering", () => {
  it("a statement fails at the limit, and its connection is destroyed, not reused", async () => {
    proxy.stallAt("stall_marker");
    await expect(select("SELECT 'stall_marker'")).rejects.toThrow(READ_TIMEOUT_MESSAGE);
    expect(await again()).toEqual({ one: 1 });
    await vi.waitFor(() => expect(proxy.links.map((l) => l.closed)).toEqual([true, false]));
  });

  it("the role check of a new connection is under the same limit", async () => {
    proxy.stallAt("pg_roles");
    await expect(select("SELECT 1")).rejects.toThrow(READ_TIMEOUT_MESSAGE);
    expect(await again()).toEqual({ one: 1 });
    expect(proxy.links).toHaveLength(2);
  });

  it.each(["BEGIN", "stall_marker", "COMMIT"])("a unit whose %s gets no answer rejects, after one limit and not two", async (at) => {
    const runner = createUnitOfWorkRunner({ pool: open() });
    const context = () => createSystemContext(randomUUID(), "probe");
    await runner.run("probe", context(), async () => undefined); // connected and verified
    proxy.stallAt(at);
    const from = performance.now();
    await expect(
      runner.run("probe", context(), (uow) => uow.tx.execute(sql`SELECT 'stall_marker'`)),
    ).rejects.toSatisfy((error: unknown) => String((error as Error).cause ?? error).includes(READ_TIMEOUT_MESSAGE));
    // A ROLLBACK sent down the dead connection would have waited out a limit of its own.
    expect(performance.now() - from).toBeLessThan(2 * LIMIT_MS);
    await expect(runner.run("probe", context(), async () => "served")).resolves.toBe("served");
    expect(proxy.links).toHaveLength(2);
  });

  it("a unit that catches the failed statement and returns commits nothing", async () => {
    const runner = createUnitOfWorkRunner({ pool: open() });
    proxy.stallAt("stall_marker");
    await expect(
      runner.run("probe", createSystemContext(randomUUID(), "probe"), async (uow) => {
        await uow.tx.execute(sql`SELECT 'stall_marker'`).catch(() => undefined);
        return "done";
      }),
    ).rejects.toThrow();
    expect(await again()).toEqual({ one: 1 });
  });
});

describe("the runtime pools' settings", () => {
  const settingsOf = (made: DbPool) =>
    made.withClient(async (client) => {
      const { query_timeout: timeout } = (client as unknown as { connectionParameters: { query_timeout?: number } })
        .connectionParameters;
      return timeout;
    });

  it("keep the socket alive and limit a statement to more than any server-side timeout", async () => {
    expect(CLIENT_QUERY_TIMEOUT_MS).toBeGreaterThan(MAX_TIMEOUT_MS);
    const keepAlive = vi.spyOn(net.Socket.prototype, "setKeepAlive");
    pool = createRuntimePool({ settings: proxied, logger, expectedRole: "ledger_app", max: 1 });
    expect(await settingsOf(pool)).toBe(CLIENT_QUERY_TIMEOUT_MS);
    expect(keepAlive).toHaveBeenCalledWith(true, expect.any(Number));
  });

  it("the owner's pool, which migrates, has no statement limit", async () => {
    pool = createOwnerPool({ settings: testDatabase().migration, logger, max: 1 });
    expect(await settingsOf(pool)).toBeFalsy();
  });
});
