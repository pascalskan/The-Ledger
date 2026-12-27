import { randomUUID } from "node:crypto";
import net from "node:net";
import { sql } from "drizzle-orm";
import pg from "pg";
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

describe("a pooled client's query, behind the wrapper", () => {
  const text = "SELECT $1::int + 1 AS n";
  type Raw = { query(...args: unknown[]): unknown };
  const through = <T>(work: (client: Raw) => Promise<T>) => open().withClient((client) => work(client as unknown as Raw));
  const called = (client: Raw, ...args: unknown[]) =>
    new Promise((resolve, reject) => {
      const returned = client.query(...args, (error: Error | null, result: { rows: unknown[] }) =>
        error ? reject(error) : resolve(result.rows),
      );
      expect(returned).toBeUndefined();
    });

  it("promise form: text and values, and a config object with its own row mode", async () => {
    await through(async (client) => {
      expect(await client.query(text, [1])).toMatchObject({ rows: [{ n: 2 }] });
      expect(await client.query({ text, values: [2], rowMode: "array" })).toMatchObject({ rows: [[3]] });
      expect(await client.query({ text, rowMode: "array" }, [3])).toMatchObject({ rows: [[4]] });
      await expect(client.query("SELECT nothing_here")).rejects.toMatchObject({ code: "42703" });
    });
  });

  it("callback form: after the text and after the values", async () => {
    await through(async (client) => {
      expect(await called(client, "SELECT 1 AS n")).toEqual([{ n: 1 }]);
      expect(await called(client, text, [1])).toEqual([{ n: 2 }]);
      await expect(called(client, "SELECT nothing_here")).rejects.toMatchObject({ code: "42703" });
    });
  });

  it("refuses a submittable and a callback inside the config object, and the connection stays usable", async () => {
    await through(async (client) => {
      expect(() => client.query(new pg.Query("SELECT 1"))).toThrow("takes no submittable");
      expect(() => client.query({ text: "SELECT 1", callback: () => undefined })).toThrow("takes no submittable");
      expect(await client.query(text, [1])).toMatchObject({ rows: [{ n: 2 }] });
    });
  });

  it("Drizzle's use, through a unit: execute and a query builder", async () => {
    const runner = createUnitOfWorkRunner({ pool: open() });
    const [executed, selected] = await runner.run("probe", createSystemContext(randomUUID(), "probe"), async (uow) => [
      (await uow.tx.execute(sql`SELECT ${"a"}::text AS v`)).rows,
      await uow.tx.select({ v: sql<string>`'b'` }).from(sql`(SELECT 1) AS one`),
    ]);
    expect(executed).toEqual([{ v: "a" }]);
    expect(selected).toEqual([{ v: "b" }]);
  });

  it("is installed once: the same client has the same query on every checkout", async () => {
    open();
    const seen = () => pool.withClient(async (client) => ({ client, query: client.query }));
    const [first, second] = [await seen(), await seen()];
    expect(second.client).toBe(first.client);
    expect(second.query).toBe(first.query);
    expect(Object.prototype.hasOwnProperty.call(first.client, "query")).toBe(true);
  });

  it("still goes through what replaces pg.Client.prototype.query after the client was first used", async () => {
    open();
    await again();
    const spy = vi.spyOn(pg.Client.prototype, "query");
    expect(await again()).toEqual({ one: 1 });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  const forms: [string, (client: Raw) => Promise<unknown>][] = [
    ["text", async (client) => client.query("SELECT 'stall_marker'")],
    ["text and values", async (client) => client.query("SELECT 'stall_marker', $1::int", [1])],
    ["config object", async (client) => client.query({ text: "SELECT 'stall_marker'", rowMode: "array" })],
    ["callback after the text", (client) => called(client, "SELECT 'stall_marker'")],
    ["callback after the values", (client) => called(client, "SELECT 'stall_marker', $1::int", [1])],
  ];

  it.each(forms)("%s: a timeout costs the client its place, and what is queued behind fails with it", async (_form, send) => {
    proxy.stallAt("stall_marker");
    const from = performance.now();
    let queuedError: unknown;
    await through(async (client) => {
      const first = expect(send(client)).rejects.toThrow(READ_TIMEOUT_MESSAGE);
      // Queued well after the first, so that its own timer would end it well after the first's.
      await new Promise((resolve) => setTimeout(resolve, 0.6 * LIMIT_MS));
      const queued = Promise.resolve(client.query("SELECT 1")).catch((error: unknown) => (queuedError = error));
      await Promise.all([first, queued]);
    });
    expect((queuedError as Error).message).toMatch(/Connection terminated|not queryable/);
    expect(performance.now() - from).toBeLessThan(1.5 * LIMIT_MS);
    expect(await again()).toEqual({ one: 1 });
    expect(proxy.links).toHaveLength(2);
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
