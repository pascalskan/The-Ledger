import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestPools,
  createUnitOfWorkRunner,
  seedCompanies,
  type TestPools,
  createSystemContext,
  type UnitOfWork,
} from "../../platform/testing/index";
import { listExpenseChangesAfter, listExpensesApprovedAfter, readAccountingFacts } from "./index";

// The two views and the three reads accounting asks (Phase 6 spec §3.4, §4.7). The rows are made with
// triggers off: how a record comes to be is tested with the module's own tables.

let pools: TestPools;
let own: World;
let other: World;
beforeAll(async () => {
  pools = createTestPools();
  own = await world();
  other = await world();
});
afterAll(async () => {
  await pools.end();
});

async function seeded(text: string, values: unknown[]): Promise<void> {
  await pools.owner.inTransaction(async (client) => {
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(text, values);
  });
}

async function record(companyId: string, type: string, approvedAt: string, status = "normalized"): Promise<string> {
  const recordId = randomUUID();
  await seeded(
    `INSERT INTO financial.records (company_id, record_id, record_type, job_id, submission_id, line_no, worker_id,
       submitted_by, is_direct, amount, currency, status, approved_by, approved_at)
     VALUES ($1, $2, $3, $4, $5, 0, $6, $6, false, 12, 'GBP', $7, $6, $8)`,
    [companyId, recordId, type, randomUUID(), randomUUID(), randomUUID(), status, approvedAt],
  );
  if (type === "expense_entry") {
    await seeded(
      `INSERT INTO financial.expense_entries (company_id, record_id, category, date_incurred, description,
         billable_to_client) VALUES ($1, $2, 'travel', '2026-02-01', 'Train', false)`,
      [companyId, recordId],
    );
  }
  return recordId;
}

async function correction(companyId: string, recordId: string, sequence: number, amount: string, category: string | null) {
  const correctionId = randomUUID();
  await seeded(
    `INSERT INTO financial.correction_records (company_id, correction_id, request_id, record_id, sequence, kind,
       job_id, currency, previous_amount, corrected_amount, corrected_category, approved_by, approved_at)
     VALUES ($1, $2, $3, $4, $5, 'adjustment', $6, 'GBP', 12, $7, $8, $9, $10)`,
    [
      companyId, correctionId, randomUUID(), recordId, sequence, randomUUID(), amount, category, randomUUID(),
      `2026-03-0${5 + sequence}T09:00:00.000002Z`,
    ],
  );
  return correctionId;
}

async function world() {
  const companyId = randomUUID();
  await seedCompanies(pools.owner, companyId);
  // Two entries of one instant and one a microsecond later.
  const first = await record(companyId, "expense_entry", "2026-03-02T10:00:00.000001Z");
  const second = await record(companyId, "expense_entry", "2026-03-02T10:00:00.000001Z");
  const third = await record(companyId, "expense_entry", "2026-03-02T10:00:00.000002Z", "voided");
  const hours = await record(companyId, "timesheet_entry", "2026-03-02T10:00:00Z");
  await correction(companyId, first, 1, "14", null);
  const latest = await correction(companyId, first, 2, "15", "materials");
  await correction(companyId, hours, 1, "20", null);
  return { companyId, first, second, third, hours, latest };
}
type World = Awaited<ReturnType<typeof world>>;

const inUnit = <T>(role: "app" | "worker", companyId: string, work: (uow: UnitOfWork) => Promise<T>): Promise<T> =>
  createUnitOfWorkRunner({ pool: pools[role] }).run(
    "financial_normalization",
    createSystemContext(companyId, "identity-cli"),
    work,
  ) as Promise<T>;

const attempt = async (text: string): Promise<string> => {
  try {
    await pools.worker.withClient((client) => client.query(text));
    return "accepted";
  } catch (error) {
    return String(((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code);
  }
};

/** A view's rows for the role: within a unit of the company, or on a bare connection with none set. */
async function count(role: "app" | "worker", view: string, companyId: string | null): Promise<number> {
  const text = `SELECT count(*)::int AS n FROM financial.${view}`;
  if (companyId === null) {
    return pools[role].withClient(async (client) => (await client.query(text)).rows[0].n as number);
  }
  const relation = view === "accounting_expenses" ? sql`financial.accounting_expenses` : sql`financial.accounting_expense_changes`;
  return inUnit(role, companyId, async (uow) => {
    const result = await uow.tx.execute(sql`SELECT count(*)::int AS n FROM ${relation}`);
    return Number((result.rows as { n: number }[])[0]!.n);
  });
}

describe.each(["worker", "app"] as const)("the views as %s", (role) => {
  it("show nothing without a company, and only the company's", async () => {
    for (const view of ["accounting_expenses", "accounting_expense_changes"]) {
      expect(await count(role, view, null), view).toBe(0);
      expect(await count(role, view, randomUUID()), view).toBe(0);
    }
    expect(await count(role, "accounting_expenses", own.companyId)).toBe(3);
    expect(await count(role, "accounting_expense_changes", own.companyId)).toBe(2);
  });
});

describe("the worker in financial", () => {
  it("has the schema and two views, and no right on any table", async () => {
    const found = await pools.owner.withClient(
      async (client) =>
        (
          await client.query(
            `SELECT c.relname, has_any_column_privilege('ledger_worker', c.oid, 'SELECT, INSERT, UPDATE') AS any,
                    has_table_privilege('ledger_worker', c.oid, 'DELETE, TRUNCATE') AS remove
               FROM pg_class AS c WHERE c.relnamespace = 'financial'::regnamespace AND c.relkind IN ('r','v')
              ORDER BY c.relname`,
          )
        ).rows as { relname: string; any: boolean; remove: boolean }[],
    );
    expect(found.filter((row) => row.any).map((row) => row.relname)).toEqual([
      "accounting_expense_changes",
      "accounting_expenses",
    ]);
    expect(found.filter((row) => row.remove)).toEqual([]);
    for (const view of ["accounting_expenses", "accounting_expense_changes"]) {
      expect(await attempt(`UPDATE financial.${view} SET record_id = record_id`)).not.toBe(
        "accepted",
      );
    }
    expect(await attempt("SELECT * FROM financial.records")).toBe("42501");
  });

  it("can run no function of the schema", async () => {
    const rows = await pools.owner.withClient(
      async (client) =>
        (
          await client.query(
            `SELECT p.proname FROM pg_proc AS p WHERE p.pronamespace = 'financial'::regnamespace
              AND has_function_privilege('ledger_worker', p.oid, 'EXECUTE')`,
          )
        ).rows,
    );
    expect(rows).toEqual([]);
  });
});

describe("the reads", () => {
  it("answer the current values, and only of expense entries of the company", async () => {
    const facts = await inUnit("worker", own.companyId, (uow) =>
      readAccountingFacts(uow, [own.first, own.third, own.hours, other.first]),
    );
    expect(facts.map((row) => row.recordId).sort()).toEqual([own.first, own.third].sort());
    expect(facts.find((row) => row.recordId === own.first)).toMatchObject({
      amount: "15.00", currency: "GBP", voided: false, sequence: 2, correctionId: own.latest,
      category: "materials", entryDate: "2026-02-01", approvedAt: "2026-03-02T10:00:00.000001Z",
    });
    expect(facts.find((row) => row.recordId === own.third)).toMatchObject({
      amount: "12.00", voided: true, sequence: 0, correctionId: null, category: "travel",
    });
    expect(await inUnit("worker", own.companyId, (uow) => readAccountingFacts(uow, []))).toEqual([]);
  });

  it("page by time and id without a row lost or repeated", async () => {
    const seen: string[] = [];
    let after: { approvedAt: string; id: string } | null = null;
    for (let page = 0; page < 5; page += 1) {
      const rows = await inUnit("worker", own.companyId, (uow) => listExpensesApprovedAfter(uow, after, 1));
      if (rows.length === 0) break;
      seen.push(rows[0]!.recordId);
      after = { approvedAt: rows[0]!.approvedAt, id: rows[0]!.recordId };
    }
    expect(seen).toEqual([...[own.first, own.second].sort(), own.third]);
  });

  it("list the corrections of expense entries alone", async () => {
    const all = await inUnit("app", own.companyId, (uow) => listExpenseChangesAfter(uow, null, 500));
    expect(all.map((row) => row.recordId)).toEqual([own.first, own.first]);
    const next = await inUnit("app", own.companyId, (uow) =>
      listExpenseChangesAfter(uow, { approvedAt: all[0]!.approvedAt, id: all[0]!.correctionId }, 500),
    );
    expect(next.map((row) => row.correctionId)).toEqual([own.latest]);
  });

  it("take at most 500", async () => {
    await expect(inUnit("worker", own.companyId, (uow) => listExpensesApprovedAfter(uow, null, 501))).rejects.toThrow();
    await expect(
      inUnit("worker", own.companyId, (uow) => readAccountingFacts(uow, Array.from({ length: 501 }, randomUUID))),
    ).rejects.toThrow();
  });
});
