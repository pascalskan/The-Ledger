import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createSystemContext,
  createTestPools,
  createUnitOfWorkRunner,
  seedCompanies,
  type TestPools,
  type UnitOfWork,
  type UnitOfWorkRunner,
} from "../../../platform/testing/index";
import { credentialRepository, linkCounterRepository, linkRepository, sessionRepository } from "./access-repositories";
import { accountRepository as accounts } from "./account-repository";

// The portal's repositories inside real units of work, as ledger_app, and the link's statements as
// ledger_worker (Phase 6a §3.1, §3.5).

let pools: TestPools;
let runner: UnitOfWorkRunner;
let workerRunner: UnitOfWorkRunner;
beforeAll(() => {
  pools = createTestPools();
  runner = createUnitOfWorkRunner({ pool: pools.app });
  workerRunner = createUnitOfWorkRunner({ pool: pools.worker });
});
afterAll(async () => {
  await pools.end();
});

const run = <T>(on: UnitOfWorkRunner, companyId: string, work: (uow: UnitOfWork) => Promise<T>): Promise<T> =>
  on.run("portal", createSystemContext(companyId, "portal-test"), work);
const inUnit = <T>(companyId: string, work: (uow: UnitOfWork) => Promise<T>) => run(runner, companyId, work);

async function seeded(text: string, values: unknown[]): Promise<void> {
  await pools.owner.inTransaction(async (client) => {
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(text, values);
  });
}

async function company() {
  const [companyId, userId] = [randomUUID(), randomUUID()];
  await seedCompanies(pools.owner, companyId);
  await seeded("INSERT INTO identity.users (company_id, user_id, display_name) VALUES ($1, $2, 'Ada')", [companyId, userId]);
  const client = async () => {
    const clientId = randomUUID();
    await seeded("INSERT INTO operational.clients (company_id, client_id, name, created_by) VALUES ($1, $2, 'Acme', $3)", [
      companyId,
      clientId,
      userId,
    ]);
    return clientId;
  };
  return { companyId, userId, client };
}

const newAccount = (clientId: string, createdBy: string, email = `${randomUUID()}@example.com`) => ({
  clientId,
  email,
  contactName: "Bea",
  allSites: true,
  createdBy,
});

async function made(of: Awaited<ReturnType<typeof company>>, email?: string): Promise<string> {
  const clientId = await of.client();
  const result = await inUnit(of.companyId, (uow) => accounts.insert(uow, newAccount(clientId, of.userId, email)));
  if (!("accountId" in result)) throw new Error("not made");
  return result.accountId;
}

describe("accounts", () => {
  it("says which of the two unique rules refused, and the unit goes on", async () => {
    const own = await company();
    const clientId = await own.client();
    const email = `${randomUUID()}@example.com`;
    await inUnit(own.companyId, (uow) => accounts.insert(uow, newAccount(clientId, own.userId, email)));
    const second = await own.client();
    const answers = await inUnit(own.companyId, async (uow) => [
      await accounts.insert(uow, newAccount(clientId, own.userId)),
      await accounts.insert(uow, newAccount(second, own.userId, email)),
      await accounts.findByClient(uow, second),
    ]);
    expect(answers).toEqual([{ taken: "client" }, { taken: "address" }, null]);
  });

  it("answers false for another account's address, and knows nothing of another company's account", async () => {
    const own = await company();
    const other = await company();
    const taken = `${randomUUID()}@example.com`;
    await made(other, taken);
    const accountId = await made(own);
    // The transaction is over after it, so the caller throws, as the commands do.
    let answer: boolean | undefined;
    await expect(
      inUnit(own.companyId, async (uow) => {
        answer = await accounts.update(uow, accountId, { email: taken });
        throw new Error("refused");
      }),
    ).rejects.toThrow("refused");
    expect(answer).toBe(false);
    expect(await inUnit(other.companyId, (uow) => accounts.find(uow, accountId))).toBeNull();
    expect(await inUnit(other.companyId, (uow) => accounts.lock(uow, accountId))).toBeNull();
    const listed = await inUnit(other.companyId, (uow) => accounts.list(uow, null, 50));
    expect(listed.map((row) => row.accountId)).not.toContain(accountId);
  });

  it("pages by the time made, microseconds kept, without repeating or missing", async () => {
    const own = await company();
    const ids = [await made(own), await made(own), await made(own)];
    const seen: string[] = [];
    let after: { position: string; accountId: string } | null = null;
    for (let page = 0; page < 3; page += 1) {
      const cursor: { position: string; accountId: string } | null = after;
      const [row]: { accountId: string; position: string }[] = await inUnit(own.companyId, (uow) => accounts.list(uow, cursor, 1));
      seen.push(row.accountId);
      after = { position: row.position, accountId: row.accountId };
    }
    expect(seen).toEqual([...ids].reverse());
  });
});

describe("access rows", () => {
  it("revokes only the account's live sessions, and those of an older lifecycle version", async () => {
    const own = await company();
    const [first, second] = [await made(own), await made(own)];
    const session = (accountId: string, version: number) =>
      seeded(
        `INSERT INTO portal.sessions (company_id, account_id, absolute_expires_at, lifecycle_version, client_switch_offs)
         VALUES ($1, $2, now() + interval '1 day', $3, 0)`,
        [own.companyId, accountId, version],
      );
    await session(first, 1);
    await session(first, 1);
    await session(second, 1);
    await session(second, 3);
    const counts = await inUnit(own.companyId, async (uow) => [
      await sessionRepository.revokeAll(uow, first, "deactivated", new Date()),
      await sessionRepository.revokeAll(uow, first, "deactivated", new Date()),
    ]);
    expect(counts).toEqual([2, 0]);
    expect(
      await run(workerRunner, own.companyId, (uow) =>
        sessionRepository.revokeStale(uow, 3, "tenant_suspended", new Date()),
      ),
    ).toBe(1);
  });

  it("lets the worker read the account, supersede a link and write the next", async () => {
    const own = await company();
    const accountId = await made(own);
    const write = () =>
      run(workerRunner, own.companyId, async (uow) => {
        expect((await accounts.find(uow, accountId))?.status).toBe("invited");
        await linkRepository.supersedeAll(uow, accountId, await accounts.readNow(uow));
        await linkRepository.insert(uow, {
          accountId,
          purpose: "invitation",
          tokenHash: randomBytes(32),
          addressHash: randomBytes(32),
          lifetimeMs: 72 * 3_600_000,
        });
      });
    await write();
    await write();
    const rows = await pools.owner.withClient(
      async (client) =>
        (
          await client.query(
            "SELECT superseded_at IS NULL AS live FROM portal.password_tokens WHERE account_id = $1 ORDER BY created_at",
            [accountId],
          )
        ).rows,
    );
    expect(rows.map((row) => row.live)).toEqual([false, true]);
  });

  it("makes the credential with no password and keeps the link counters in the portal", async () => {
    const own = await company();
    const accountId = await made(own);
    const hash = randomBytes(32);
    const counter = await inUnit(own.companyId, async (uow) => {
      await credentialRepository.insert(uow, accountId);
      await credentialRepository.clear(uow, accountId);
      const first = await linkCounterRepository.lock(uow.tx, hash, "invitation");
      await linkCounterRepository.save(uow.tx, hash, "invitation", { ...first, count: 2, blockedUntil: new Date(0) });
      return linkCounterRepository.lock(uow.tx, hash, "invitation");
    });
    expect(counter.count).toBe(2);
    const staff = await pools.owner.withClient(
      async (client) =>
        (await client.query("SELECT 1 FROM identity.sign_in_attempts WHERE address_hash = $1", [hash])).rowCount,
    );
    expect(staff).toBe(0);
  });
});
