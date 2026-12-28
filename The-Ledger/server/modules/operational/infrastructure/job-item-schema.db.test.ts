import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createSystemContext,
  createTestPools,
  createUnitOfWorkRunner,
  seedCompanies,
  type TestPools,
  type UnitOfWork,
} from "../../../platform/testing/index";
import { scopeOf } from "../domain/access-policy";
import type { UserId } from "../domain/ids";
import { JobItemTitle, type JobItemId } from "../domain/job-items";
import type { JobId } from "../domain/job-ids";
import { deliverableRepository, milestoneRepository } from "./job-item-repository";

// The catalogue, checks, keys and triggers of part 3.4's tables (§3.9, §3.12), and the writes
// ledger_app needs on real rows. Rows are written as the owner unless said, whom no grant stops.
// The column grants are in grants.db.test.ts.

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

async function rows<T = Record<string, unknown>>(sql: string, values: unknown[] = [], pool: TestPools["app"] = pools.owner): Promise<T[]> {
  return pool.withClient(async (client) => (await client.query(sql, values)).rows as T[]);
}

const lines = async (sql: string) => (await rows<{ line: string }>(sql)).map((row) => row.line);

/** The SQLSTATE and constraint that refused the statement, or "accepted". */
async function outcome(sql: string, values: unknown[] = [], pool: TestPools["app"] = pools.owner): Promise<string> {
  try {
    await rows(sql, values, pool);
    return "accepted";
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return constraint === undefined ? String(code) : `${code} ${constraint}`;
  }
}

type Row = Record<string, unknown>;

const insert = (table: string, row: Row, pool: TestPools["app"] = pools.owner) =>
  outcome(
    `INSERT INTO operational.${table} (${Object.keys(row).join(", ")})
     VALUES (${Object.keys(row).map((_, i) => `$${i + 1}`).join(", ")})`,
    Object.values(row),
    pool,
  );

async function add(table: string, row: Row): Promise<void> {
  expect(await insert(table, row), table).toBe("accepted");
}

/** A company with one draft job. */
async function world() {
  const [companyId, userId, clientId, siteId, jobId] = Array.from({ length: 5 }, () => randomUUID()) as [
    string, string, string, string, string,
  ];
  await seedCompanies(pools.owner, companyId);
  await rows("INSERT INTO identity.users (company_id, user_id, display_name) VALUES ($1, $2, 'Ada')", [companyId, userId]);
  await add("clients", { company_id: companyId, client_id: clientId, name: "A", created_by: userId });
  await add("sites", {
    company_id: companyId, site_id: siteId, client_id: clientId, name: "D", address_street: "S", address_city: "C",
    address_postcode: "P", address_country: "GB", site_type: "other", created_by: userId,
  });
  await add("jobs", {
    company_id: companyId, job_id: jobId, client_id: clientId, site_id: siteId, title: "Clean",
    assigned_pm_id: userId, scheduled_date: "2026-03-01", created_by: userId,
  });
  return { companyId, userId, jobId };
}

const TABLES = [
  { table: "job_milestones", id: "milestone_id", status: "upcoming" },
  { table: "job_deliverables", id: "deliverable_id", status: "pending" },
] as const;
const PART_3_4 = `(${TABLES.map((t) => `'operational.${t.table}'::regclass`).join(",")})`;

const item = (w: Awaited<ReturnType<typeof world>>, t: (typeof TABLES)[number], change: Row = {}): Row => ({
  company_id: w.companyId,
  [t.id]: randomUUID(),
  job_id: w.jobId,
  title: "Roof",
  status: t.status,
  created_by: w.userId,
  ...change,
});

describe("the catalogue of part 3.4", () => {
  it("has the specified indexes, columns and keys, each key holding company_id", async () => {
    expect(
      await lines(
        `SELECT c.relname || CASE WHEN i.indisunique THEN ' unique ' ELSE ' ' END
                || regexp_replace(pg_get_indexdef(i.indexrelid), '^.* USING btree ', '') AS line
           FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
          WHERE i.indrelid IN ${PART_3_4} ORDER BY c.relname COLLATE "C"`,
      ),
    ).toEqual([
      "job_deliverables_company_id_job_id_deliverable_id_idx (company_id, job_id, deliverable_id)",
      "job_deliverables_pkey unique (company_id, deliverable_id)",
      "job_milestones_company_id_job_id_milestone_id_idx (company_id, job_id, milestone_id)",
      "job_milestones_pkey unique (company_id, milestone_id)",
    ]);

    const columns = await lines(
      `SELECT c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
              || CASE WHEN a.attnotnull THEN ' not null' ELSE '' END
              || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '') AS line
         FROM pg_attribute a
         JOIN pg_class c ON c.oid = a.attrelid
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE c.oid IN ${PART_3_4} AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY c.relname COLLATE "C", a.attnum`,
    );
    const stamped = (name: string) => `${name} timestamp with time zone not null default clock_timestamp()`;
    const shared = (id: string) => [
      `${id} uuid not null`, "company_id uuid not null", "job_id uuid not null", "title text not null",
      "description text", "status text not null",
    ];
    const tail = [
      "removed_at timestamp with time zone", "removed_by uuid", "created_by uuid not null", stamped("created_at"),
      stamped("updated_at"),
    ];
    expect(columns).toEqual([
      ...[...shared("deliverable_id"), "issued_date date", ...tail].map((c) => `job_deliverables.${c}`),
      ...[...shared("milestone_id"), "target_date date", "completed_date date", ...tail].map(
        (c) => `job_milestones.${c}`,
      ),
    ]);

    const keys = await lines(
      `SELECT c.relname || ' ' || k.conname || ' ' || pg_get_constraintdef(k.oid) AS line
         FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
        WHERE c.oid IN ${PART_3_4} AND k.contype IN ('p','u','f')
        ORDER BY c.relname COLLATE "C", k.conname COLLATE "C"`,
    );
    const to = (columns: string, target: string) => `FOREIGN KEY (${columns}) REFERENCES ${target} ON DELETE RESTRICT`;
    const user = (column: string) => to(`company_id, ${column}`, "identity.users(company_id, user_id)");
    expect(keys).toEqual(
      TABLES.map((t) => t)
        .reverse()
        .flatMap(({ table, id }) =>
          [
            `company_id_fkey ${to("company_id", "tenant.companies(company_id)")}`,
            `created_by_fkey ${user("created_by")}`,
            `job_id_fkey ${to("company_id, job_id", "operational.jobs(company_id, job_id)")}`,
            `pkey PRIMARY KEY (company_id, ${id})`,
            `removed_by_fkey ${user("removed_by")}`,
          ].map((tail) => `${table} ${table}_${tail}`),
        ),
    );
  });
});

describe.each(TABLES)("operational.$table", (t) => {
  it("accepts every value at its limit and each status, and refuses each bad one by name", async () => {
    const w = await world();
    await add(t.table, item(w, t, { title: "a".repeat(200), description: `a\n${"b".repeat(3998)}` }));
    const statuses =
      t.table === "job_milestones" ? ["upcoming", "in_progress", "completed", "delayed"] : ["pending", "submitted", "approved"];
    for (const status of statuses) await add(t.table, item(w, t, { status }));
    const bad: [string, Row][] = [
      ["title", { title: "" }],
      ["title", { title: " a" }],
      ["title", { title: "a".repeat(201) }],
      ["title", { title: "a\nb" }],
      ["description", { description: "" }],
      ["description", { description: "a".repeat(4001) }],
      ["status", { status: "done" }],
      ["removed", { removed_at: new Date() }],
      ["removed", { removed_by: w.userId }],
    ];
    for (const [check, change] of bad) {
      expect(await insert(t.table, item(w, t, change)), JSON.stringify(change)).toBe(`23514 ${t.table}_${check}_check`);
    }
  });

  it("names a job and a creator of its own company", async () => {
    const [a, b] = [await world(), await world()];
    expect(await insert(t.table, item(a, t, { job_id: b.jobId }))).toBe(`23503 ${t.table}_job_id_fkey`);
    expect(await insert(t.table, item(a, t, { created_by: b.userId }))).toBe(`23503 ${t.table}_created_by_fkey`);
  });

  it("keeps its id, job and creator, is removed once, and is never deleted", async () => {
    const w = await world();
    const row = item(w, t);
    const id = row[t.id] as string;
    await add(t.table, row);
    const update = (set: string, values: unknown[] = []) =>
      outcome(`UPDATE operational.${t.table} SET ${set} WHERE ${t.id} = $1`, [id, ...values]);
    for (const column of ["company_id", t.id, "job_id", "created_by"]) {
      expect(await update(`${column} = $2`, [randomUUID()]), column).toBe("42501");
    }
    expect(await update("created_at = now() - interval '1 day'")).toBe("42501");
    expect(await update("title = 'New', status = status")).toBe("accepted");
    expect(await update("removed_at = now(), removed_by = created_by")).toBe("accepted");
    expect(await update("removed_at = now() + interval '1 second'")).toBe("42501");
    expect(await update("removed_at = NULL, removed_by = NULL")).toBe("42501");
    expect(await update("removed_by = $2", [randomUUID()])).toBe("42501");
    expect(await outcome(`DELETE FROM operational.${t.table} WHERE ${t.id} = $1`, [id])).toBe("42501");
    expect(await outcome(`TRUNCATE operational.${t.table}`)).toBe("42501");
  });

  it("lets ledger_app write with its granted columns and lock a row", async () => {
    const w = await world();
    const row = item(w, t, t.table === "job_milestones" ? { target_date: "2026-04-01", completed_date: null } : { issued_date: null });
    const id = row[t.id] as string;
    expect(await insert(t.table, row, pools.app)).toBe("accepted");
    expect(await outcome(`SELECT 1 FROM operational.${t.table} WHERE ${t.id} = $1 FOR NO KEY UPDATE`, [id], pools.app)).toBe("accepted");
    const dates = t.table === "job_milestones" ? "target_date = NULL, completed_date = '2026-04-02'" : "issued_date = '2026-04-02'";
    expect(
      await outcome(
        `UPDATE operational.${t.table} SET title = 'T', description = 'D', status = status, ${dates},
           removed_at = clock_timestamp(), removed_by = created_by, updated_at = clock_timestamp() WHERE ${t.id} = $1`,
        [id],
        pools.app,
      ),
    ).toBe("accepted");
    expect(await outcome(`SELECT 1 FROM operational.${t.table}`, [], pools.worker)).toBe("42501");
  });
});

describe("the repositories of a job's items, called directly (§4.3)", () => {
  it.each([milestoneRepository, deliverableRepository as unknown as typeof milestoneRepository].map((repository, index) => [TABLES[index]!.table, repository] as const))(
    "of %s give a worker nothing and refuse another company's scope",
    async (_table, repository) => {
      const w = await world();
      const runner = createUnitOfWorkRunner({ pool: pools.app });
      const inUnit = <T>(work: (uow: UnitOfWork) => Promise<T>) =>
        runner.run("operational", createSystemContext(w.companyId, "operational-test"), work);
      const scope = (role: string, companyId = w.companyId) => scopeOf({ role, userId: w.userId as UserId, companyId });
      const [itemId, jobId] = [randomUUID() as JobItemId, w.jobId as JobId];
      await inUnit((uow) =>
        repository.insert(uow, {
          itemId,
          jobId,
          createdBy: w.userId as UserId,
          title: new JobItemTitle("Roof"),
          description: null,
          status: (_table === "job_milestones" ? "upcoming" : "pending") as never,
          dates: (_table === "job_milestones" ? { targetDate: null, completedDate: null } : { issuedDate: null }) as never,
        }),
      );
      expect(await inUnit((uow) => repository.find(uow, scope("ceo"), itemId))).not.toBeNull();

      const worker = scope("worker");
      expect(await inUnit((uow) => repository.find(uow, worker, itemId))).toBeNull();
      expect(await inUnit((uow) => repository.lock(uow, worker, itemId))).toBeNull();
      expect(await inUnit((uow) => repository.list(uow, worker, jobId, null, 10))).toEqual([]);
      const writes = (of: ReturnType<typeof scope>) => [
        () => inUnit((uow) => repository.update(uow, of, itemId, { title: new JobItemTitle("Other") })),
        () => inUnit((uow) => repository.remove(uow, of, itemId, w.userId as UserId)),
      ];
      for (const write of writes(worker)) await expect(write()).rejects.toThrow("wrote 0");

      const stranger = scope("ceo", randomUUID());
      for (const call of [
        () => inUnit((uow) => repository.find(uow, stranger, itemId)),
        () => inUnit((uow) => repository.lock(uow, stranger, itemId)),
        () => inUnit((uow) => repository.list(uow, stranger, jobId, null, 10)),
        ...writes(stranger),
      ]) {
        await expect(call()).rejects.toThrow("another company");
      }
      expect(await inUnit((uow) => repository.find(uow, scope("ceo"), itemId))).toMatchObject({
        title: "Roof",
        removedAt: null,
      });
    },
  );
});
