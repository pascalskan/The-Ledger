import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { Router } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createExecutionContext, toCompanyId } from "../context/execution-context";
import type { UnitOfWork } from "../db/unit-of-work";
import { ForbiddenError } from "../errors/app-error";
import { UnitOfWorkClosedError, UnitOfWorkIntegrityError } from "../errors/platform-errors";
import { createLogger } from "../logging/logger";
import { createTestPools, type TestPools } from "../testing";
import { stubStatusPort } from "../testing/stub-tenant-module";
import { buildRegistries } from "./build-registries";
import { tenantStatusPort, userAuthorityPort, type UserAuthorityPort } from "./platform-ports";
import { bind } from "./ports";

// PA2-03, Phase 0 spec §4.11.5 (G2-147): a unit cannot commit past a refused, failed or unsettled
// `lockAndConfirm`, as another module holds it (through `ports.get`).

let pools: TestPools;
beforeAll(async () => {
  pools = createTestPools();
  await pools.owner.withClient(async (c) => {
    await c.query("CREATE SCHEMA IF NOT EXISTS uow_probe");
    await c.query("CREATE TABLE IF NOT EXISTS uow_probe.authority_probe (id uuid PRIMARY KEY)");
    await c.query("GRANT USAGE ON SCHEMA uow_probe TO ledger_runtime");
    await c.query("GRANT SELECT, INSERT ON uow_probe.authority_probe TO ledger_runtime");
  });
});
afterAll(async () => {
  await pools.end();
});

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => void unhandled.push(reason);
beforeAll(() => void process.on("unhandledRejection", onUnhandled));
afterAll(() => void process.off("unhandledRejection", onUnhandled));
beforeEach(() => {
  unhandled.length = 0;
});

let confirm: UserAuthorityPort["lockAndConfirm"];

/** The wrapped port as a requiring module holds it, and a unit of that module's runner. */
function wired() {
  let port: UserAuthorityPort | undefined;
  const registries = buildRegistries({
    modules: [
      { name: "tenant", providesPorts: [bind(tenantStatusPort, () => stubStatusPort())] },
      {
        name: "identity",
        providesPorts: [
          bind(userAuthorityPort, () => ({ check: async () => null, lockAndConfirm: (uow, roles) => confirm(uow, roles) })),
        ],
      },
      {
        name: "caller",
        requiresPorts: [userAuthorityPort],
        apiRouters: {
          "/__caller": (deps) => {
            port = deps.ports.get(userAuthorityPort);
            return Router();
          },
        },
      },
    ],
    process: "api",
    pool: pools.app,
    logger: createLogger({ service: "api", level: "fatal" }),
    nodeEnv: "test",
  });
  const context = createExecutionContext({
    companyId: toCompanyId(randomUUID()),
    actor: { kind: "user", userId: randomUUID(), role: "pm" },
  });
  const run = <T>(work: (uow: UnitOfWork) => Promise<T>) => registries.runner.forModule("caller")(context, work);
  return { port: port!, run };
}

const write = (uow: UnitOfWork, id: string) => uow.tx.execute(sql`INSERT INTO uow_probe.authority_probe (id) VALUES (${id})`);
const written = async (id: string) =>
  (await pools.owner.withClient((c) => c.query("SELECT 1 FROM uow_probe.authority_probe WHERE id = $1", [id]))).rowCount;

/** Runs `work` after a write, and expects the unit to commit nothing and reject with `error`. */
async function rolledBack(
  work: (port: UserAuthorityPort, uow: UnitOfWork) => Promise<unknown>,
  error: abstract new (...args: never[]) => Error,
) {
  const { port, run } = wired();
  const id = randomUUID();
  await expect(
    run(async (uow) => {
      await write(uow, id);
      await work(port, uow);
      return "done";
    }),
  ).rejects.toBeInstanceOf(error);
  expect(await written(id)).toBe(0);
}

const query = (uow: UnitOfWork) => uow.tx.execute(sql`SELECT pg_sleep(0.05)`);
const settleLater = () => new Promise((resolve) => setTimeout(resolve, 200));

describe("lockAndConfirm", () => {
  it("an awaited, confirmed call commits, and is made inside the caller's own transaction", async () => {
    let inside: unknown;
    confirm = async (uow) => {
      inside = (await uow.tx.execute(sql`SELECT pg_current_xact_id()::text AS id`)).rows[0];
    };
    const { port, run } = wired();
    const id = randomUUID();
    const outer = await run(async (uow) => {
      await write(uow, id);
      await port.lockAndConfirm(uow, ["pm"]);
      return (await uow.tx.execute(sql`SELECT pg_current_xact_id()::text AS id`)).rows[0];
    });
    expect(inside).toEqual(outer);
    expect(await written(id)).toBe(1);
  });

  const refuse = async (uow: UnitOfWork) => {
    await query(uow);
    throw new ForbiddenError();
  };

  it("a refusal rolls the unit back", async () => {
    confirm = refuse;
    await rolledBack((port, uow) => port.lockAndConfirm(uow, ["pm"]), ForbiddenError);
  });

  it("a refusal the caller catches still commits nothing and answers ForbiddenError", async () => {
    confirm = refuse;
    await rolledBack((port, uow) => port.lockAndConfirm(uow, ["pm"]).catch(() => undefined), ForbiddenError);
  });

  it("any other failure the caller catches commits nothing either", async () => {
    confirm = async () => {
      throw new Error("a fault in the port");
    };
    await rolledBack((port, uow) => port.lockAndConfirm(uow, ["pm"]).catch(() => undefined), UnitOfWorkIntegrityError);
  });

  it("a call not awaited that later refuses: nothing commits, and the rejection ends nothing", async () => {
    confirm = refuse;
    await rolledBack(async (port, uow) => void port.lockAndConfirm(uow, ["pm"]), UnitOfWorkIntegrityError);
    await settleLater();
    expect(unhandled).toEqual([]);
  });

  it("a call not awaited that would have confirmed: nothing commits", async () => {
    confirm = async (uow) => void (await query(uow));
    await rolledBack(async (port, uow) => void port.lockAndConfirm(uow, ["pm"]), UnitOfWorkIntegrityError);
    await settleLater();
    expect(unhandled).toEqual([]);
  });

  it("is refused on a unit that has ended", async () => {
    confirm = async () => undefined;
    const { port, run } = wired();
    const stale = await run(async (uow) => uow);
    await expect(port.lockAndConfirm(stale, ["pm"])).rejects.toBeInstanceOf(UnitOfWorkClosedError);
  });
});
