import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createSystemContext,
  createTestPools,
  createUnitOfWorkRunner,
  seedCompanies,
  type TestPools,
  type UnitOfWork,
} from "../../../platform/testing/index";
import { EXPENSE_CATEGORIES, ISSUE_TYPES, OBSERVATION_TYPES, SEVERITIES } from "../domain/codes";
import { seedCatalogued } from "../catalogue-fixture.test";
import type { NewExpense, NewFile, NewIssue, NewReport } from "../domain/repositories";
import { expenseRepository } from "./expense-repository";
import { fileRepository, insertFiles } from "./file-repository";
import { issueStatusAt, RESOLVED_ISSUE_OPEN_MS } from "../domain/issue";
import { issueRepository } from "./issue-repository";
import { limitNoticeRepository } from "./limit-notice-repository";
import { warningRepository } from "./warning-repository";
import { mineRepository } from "./mine-repository";
import { reportRepository } from "./report-repository";

// The catalogue, checks, keys and triggers of part 4.2's tables (§3.5, §3.6, §3.8 to §3.9a, §3.11,
// §3.12), written as the owner, whom no grant stops; then the repositories as ledger_app. The
// privileges are in grants.db.test.ts, part 4.1 in schema.db.test.ts.

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

type Row = Record<string, unknown>;
type Query = (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }>;

/** SQLSTATE with the constraint that refused, or else the database's message. */
function refusalOf(error: unknown): string {
  const found = ((error as { cause?: unknown }).cause ?? error) as {
    code?: string;
    constraint?: string;
    message?: string;
  };
  return `${found.code} ${found.constraint ?? found.message}`;
}

async function attempt(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
    return "accepted";
  } catch (error) {
    return refusalOf(error);
  }
}

async function rows<T = Row>(text: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(text, values)).rows as T[]);
}
const lines = async (text: string) => (await rows<{ line: string }>(text)).map((row) => row.line);
const outcome = (text: string, values: unknown[] = []) => attempt(() => rows(text, values));
/** Several statements in one transaction of the owner. */
const together = (work: (query: Query) => Promise<unknown>) =>
  attempt(() => pools.owner.inTransaction((client) => work((text, values) => client.query(text, values))));

const insertText = (table: string, row: Row) => {
  const columns = Object.keys(row);
  return `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`;
};
const insert = (query: Query, table: string, row: Row) => query(insertText(table, row), Object.values(row));
const alone = (table: string, row: Row) => outcome(insertText(table, row), Object.values(row));

async function add(table: string, row: Row): Promise<void> {
  expect.soft(await outcome(insertText(table, row), Object.values(row)), table).toBe("accepted");
}

const violates = (constraint: string) => `23514 ${constraint}`;
const refused = (message: string) => `42501 ${message}`;
const AT = new Date("2026-03-02T08:00:00Z");

/** A company with a manager and a worker assigned to one job. */
async function world() {
  const [companyId, managerId, workerId, clientId, siteId, jobId, assignmentId] = Array.from({ length: 7 }, () =>
    randomUUID(),
  ) as [string, string, string, string, string, string, string];
  await seedCompanies(pools.owner, companyId);
  for (const userId of [managerId, workerId]) {
    await add("identity.users", { company_id: companyId, user_id: userId, display_name: "Ada" });
  }
  await add("operational.clients", { company_id: companyId, client_id: clientId, name: "A", created_by: managerId });
  await add("operational.sites", {
    company_id: companyId, site_id: siteId, client_id: clientId, name: "D", address_street: "S", address_city: "C",
    address_postcode: "P", address_country: "GB", site_type: "other", created_by: managerId,
  });
  await add("operational.worker_profiles", {
    company_id: companyId, user_id: workerId, classification: "employee", created_by: managerId,
  });
  await add("operational.jobs", {
    company_id: companyId, job_id: jobId, client_id: clientId, site_id: siteId, title: "Clean",
    assigned_pm_id: managerId, scheduled_date: "2026-03-01", created_by: managerId,
  });
  await add("operational.job_assignments", {
    company_id: companyId, assignment_id: assignmentId, job_id: jobId, worker_id: workerId, assigned_by: managerId,
  });
  const [itemId, assetId] = [randomUUID(), randomUUID()];
  await seedCatalogued(pools.owner, companyId, managerId, { stock: [itemId], assets: [assetId] });
  return { companyId, managerId, workerId, clientId, jobId, siteId, assignmentId, itemId, assetId };
}

type World = Awaited<ReturnType<typeof world>>;

async function shift(w: World): Promise<string> {
  const shiftId = randomUUID();
  await add("operational.shift_keys", { company_id: w.companyId, shift_id: shiftId });
  await add("operational.shifts", {
    company_id: w.companyId, shift_id: shiftId, assignment_id: w.assignmentId, job_id: w.jobId, worker_id: w.workerId,
    status: "ended", started_at: AT, ended_at: new Date(AT.getTime() + 3_600_000), break_minutes: 0,
    offline_queued: false, recorded_by: w.workerId, end_received_at: AT,
  });
  return shiftId;
}

type Kind = "report" | "expense";

const header = (w: World, id: string, kind: Kind, shiftId: string | null, change: Row = {}): Row => ({
  company_id: w.companyId, submission_id: id, submission_type: kind, job_id: w.jobId, submitter_id: w.workerId,
  shift_id: shiftId, requires_ceo: false, ...change,
});

const content = (w: World, id: string, kind: Kind, change: Row = {}): Row =>
  kind === "report"
    ? { company_id: w.companyId, submission_id: id, work_summary: "Rewired", ...change }
    : {
        company_id: w.companyId, submission_id: id, amount: "12.50", category: "travel", date_incurred: "2026-03-02",
        description: "Bus", ...change,
      };

const contentTable = (kind: Kind) => `review.${kind}_submissions`;

/** A header with its content in one transaction, and whatever else is written in it. */
async function make(
  w: World,
  kind: Kind,
  options: { header?: Row; content?: Row; also?: (query: Query, id: string) => Promise<unknown> } = {},
) {
  const id = randomUUID();
  const shiftId = kind === "report" ? await shift(w) : null;
  const result = await together(async (query) => {
    await insert(query, "review.submissions", header(w, id, kind, shiftId, options.header));
    await insert(query, contentTable(kind), content(w, id, kind, options.content));
    await options.also?.(query, id);
  });
  return { id, result };
}

async function made(w: World, kind: Kind, options: Parameters<typeof make>[2] = {}) {
  const row = await make(w, kind, options);
  expect(row.result).toBe("accepted");
  return row;
}

const stockLine = (w: World, id: string, change: Row = {}): Row => ({
  company_id: w.companyId, submission_id: id, line_no: 1, stock_item_id: w.itemId, quantity: "2.500", unit: "m",
  ...change,
});
const equipmentLine = (w: World, id: string, change: Row = {}): Row => ({
  company_id: w.companyId, submission_id: id, line_no: 1, asset_id: w.assetId, duration_minutes: 30, ...change,
});
const observation = (w: World, id: string, change: Row = {}): Row => ({
  company_id: w.companyId, submission_id: id, observation_no: 1, observation_type: "defect", description: "A crack",
  ...change,
});
const LINES = {
  "review.report_stock_lines": stockLine,
  "review.report_equipment_lines": equipmentLine,
  "review.report_qa_observations": observation,
};
type LineTable = keyof typeof LINES;

/** A report with one line of each of the three tables. */
const full = (w: World) =>
  made(w, "report", {
    also: async (query, id) => {
      for (const [table, row] of Object.entries(LINES)) await insert(query, table, row(w, id));
    },
  });

const issueRow = (w: World, change: Row = {}): Row => ({
  company_id: w.companyId, issue_id: randomUUID(), job_id: w.jobId, site_id: w.siteId, reported_by: w.workerId,
  issue_type: "access", severity: "operational", title: "Gate", description: "Locked", ...change,
});

/** The stamps of each status, and of the two ways of being closed. */
const stamps = (w: World, ...names: ("acknowledged" | "in_progress" | "resolved" | "closed")[]): Row =>
  Object.fromEntries(
    names.flatMap((name) => [
      [`${name}_at`, AT],
      [`${name}_by`, w.managerId],
    ]),
  );
const REASON = "A duplicate report";
const standing = (w: World) => ({
  open: { status: "open" },
  acknowledged: { status: "acknowledged", ...stamps(w, "acknowledged") },
  in_progress: { status: "in_progress", ...stamps(w, "acknowledged", "in_progress") },
  resolved: { status: "resolved", ...stamps(w, "acknowledged", "resolved") },
  closed: { status: "closed", ...stamps(w, "acknowledged", "resolved", "closed") },
});
type Status = keyof ReturnType<typeof standing>;
const STATUSES: Status[] = ["open", "acknowledged", "in_progress", "resolved", "closed"];

async function issue(w: World, change: Row = {}): Promise<string> {
  const row = issueRow(w, change);
  await add("review.issue_logs", row);
  return row.issue_id as string;
}

const set = (table: string, key: string, id: string, change: Row): [string, unknown[]] => {
  const columns = Object.keys(change);
  return [
    `UPDATE review.${table} SET ${columns.map((c, i) => `${c} = $${i + 2}`).join(", ")} WHERE ${key} = $1`,
    [id, ...Object.values(change)],
  ];
};
const update = (table: string, key: string, id: string, change: Row) => outcome(...set(table, key, id, change));
const changeHeader = (id: string, change: Row) => update("submissions", "submission_id", id, change);
const changeIssue = (id: string, change: Row) => update("issue_logs", "issue_id", id, change);
const opened = (w: World): Row => ({ opened_at: AT, opened_by: w.managerId });
const approved = (w: World): Row => ({ status: "approved", decided_at: AT, decided_by: w.managerId });
const withdrawn: Row = { status: "withdrawn", withdrawn_at: AT };

const file = (w: World, owner: Row, change: Row = {}): Row => ({
  company_id: w.companyId, file_id: randomUUID(), purpose: "report_photo", position: 1, content_type: "image/jpeg",
  byte_size: 100, uploaded_by: w.workerId, ...owner, ...change,
});

/** A final key of the company, as a confirm makes one. */
const keyOf = (w: World) => `${w.companyId}/files/${randomUUID()}`;

const TABLES = [
  "expense_submissions", "files", "issue_logs", "report_equipment_lines", "report_qa_observations",
  "report_stock_lines", "report_submissions", "submission_limit_notices",
];
const PART_4_2 = `(${TABLES.map((name) => `'review.${name}'::regclass`).join(",")})`;

describe("the catalogue of part 4.2", () => {
  it("has the specified columns, types, nulls and defaults", async () => {
    const actual = await lines(
      `SELECT c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
              || CASE WHEN a.attnotnull THEN ' not null' ELSE '' END
              || COALESCE(' default ' || pg_get_expr(d.adbin, d.adrelid), '') AS line
         FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid IN ${PART_4_2} AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY c.relname COLLATE "C", a.attnum`,
    );
    const time = "timestamp with time zone";
    const of = (table: string, columns: string[]) => columns.map((column) => `${table}.${column}`);
    const keys = ["submission_id uuid not null", "company_id uuid not null"];
    expect(actual).toEqual([
      ...of("expense_submissions", [
        ...keys, "amount numeric(12,2) not null", "currency text not null default 'GBP'::text", "category text not null",
        "date_incurred date not null", "description text not null", "billable_to_client boolean not null default false",
        "source_issue_id uuid", `assignment_removed_at ${time}`, "receipt_override_reason text",
        "direct_reason text",
      ]),
      ...of("files", [
        "file_id uuid not null", "company_id uuid not null", "submission_id uuid", "issue_id uuid",
        "purpose text not null", "observation_no integer", "position integer not null", "content_type text not null",
        "byte_size integer not null", "storage_key text", "copied_from_file_id uuid", "uploaded_by uuid not null",
        `created_at ${time} not null default clock_timestamp()`, `uploaded_at ${time}`, `erased_at ${time}`,
      ]),
      ...of("issue_logs", [
        "issue_id uuid not null", "company_id uuid not null", "job_id uuid not null", "site_id uuid not null",
        "reported_by uuid not null", "issue_type text not null", "severity text not null", "title text not null",
        "description text not null", "cost_request boolean not null default false", `captured_at ${time}`,
        "offline_queued boolean not null default false", "device_id text", `assignment_removed_at ${time}`,
        `created_at ${time} not null default clock_timestamp()`,
        "created_xact xid8 not null default pg_current_xact_id()", "status text not null default 'open'::text",
        `acknowledged_at ${time}`, "acknowledged_by uuid", `in_progress_at ${time}`, "in_progress_by uuid",
        `resolved_at ${time}`, "resolved_by uuid", "resolution_note text", `closed_at ${time}`, "closed_by uuid",
        "close_reason text",
      ]),
      ...of("report_equipment_lines", [
        ...keys, "line_no integer not null", "asset_id uuid not null", "duration_minutes integer not null", "notes text",
      ]),
      ...of("report_qa_observations", [
        ...keys, "observation_no integer not null", "observation_type text not null", "description text not null",
      ]),
      ...of("report_stock_lines", [
        ...keys, "line_no integer not null", "stock_item_id uuid not null", "quantity numeric(12,3) not null",
        "unit text not null", "notes text",
      ]),
      ...of("report_submissions", [...keys, "work_summary text not null"]),
      ...of("submission_limit_notices", [
        "notice_id uuid not null", "company_id uuid not null", "account_id uuid not null", "job_id uuid not null",
        "notice_date date not null", "limit_code text not null",
        `first_hit_at ${time} not null default clock_timestamp()`,
      ]),
    ]);
  });

  it("has the specified keys, each holding the company", async () => {
    const actual = await lines(
      `SELECT conname || ' ' || pg_get_constraintdef(oid) AS line
         FROM pg_constraint WHERE conrelid IN ${PART_4_2} AND contype IN ('p','f','u')`,
    );
    const RESTRICT = "ON DELETE RESTRICT";
    const primary = (table: string, columns: string) => `${table}_pkey PRIMARY KEY (${columns})`;
    const company = (table: string) =>
      `${table}_company_id_fkey FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ${RESTRICT}`;
    const user = (table: string, column: string) =>
      `${table}_${column}_fkey FOREIGN KEY (company_id, ${column}) REFERENCES identity.users(company_id, user_id) ${RESTRICT}`;
    const job = (table: string) =>
      `${table}_job_id_fkey FOREIGN KEY (company_id, job_id) REFERENCES operational.jobs(company_id, job_id) ${RESTRICT}`;
    const toHeader = (table: string) =>
      `${table}_submission_id_fkey FOREIGN KEY (company_id, submission_id) REFERENCES review.submissions(company_id, submission_id) ${RESTRICT}`;
    const toIssue = (table: string, column: string) =>
      `${table}_${column}_fkey FOREIGN KEY (company_id, ${column}) REFERENCES review.issue_logs(company_id, issue_id) ${RESTRICT}`;
    const toInventory = (table: string, column: string, target: string) =>
      `${table}_${column}_fkey FOREIGN KEY (company_id, ${column}) REFERENCES inventory.${target}(company_id, ${column}) ${RESTRICT}`;
    expect([...actual].sort()).toEqual(
      [
        ...TABLES.map(company),
        primary("report_submissions", "company_id, submission_id"),
        primary("expense_submissions", "company_id, submission_id"),
        primary("report_stock_lines", "company_id, submission_id, line_no"),
        primary("report_equipment_lines", "company_id, submission_id, line_no"),
        primary("report_qa_observations", "company_id, submission_id, observation_no"),
        primary("issue_logs", "company_id, issue_id"),
        primary("files", "company_id, file_id"),
        primary("submission_limit_notices", "company_id, notice_id"),
        ...["report_submissions", "report_stock_lines", "report_equipment_lines", "report_qa_observations",
          "expense_submissions", "files"].map(toHeader),
        toIssue("expense_submissions", "source_issue_id"),
        toIssue("files", "issue_id"),
        `files_observation_fkey FOREIGN KEY (company_id, submission_id, observation_no) REFERENCES review.report_qa_observations(company_id, submission_id, observation_no) ${RESTRICT}`,
        toInventory("report_stock_lines", "stock_item_id", "stock_items"),
        toInventory("report_equipment_lines", "asset_id", "assets"),
        job("issue_logs"),
        job("submission_limit_notices"),
        `issue_logs_site_id_fkey FOREIGN KEY (company_id, site_id) REFERENCES operational.sites(company_id, site_id) ${RESTRICT}`,
        ...["reported_by", "acknowledged_by", "in_progress_by", "resolved_by", "closed_by"].map((column) =>
          user("issue_logs", column),
        ),
        user("files", "uploaded_by"),
        user("submission_limit_notices", "account_id"),
        "submission_limit_notices_key UNIQUE (company_id, account_id, job_id, notice_date, limit_code)",
      ].sort(),
    );
  });

  it("has the indexes of §3.12", async () => {
    const actual = await lines(
      `SELECT c.relname || ' ' || regexp_replace(pg_get_indexdef(i.indexrelid), '^.* USING btree ', '') AS line
         FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
        WHERE i.indrelid IN ${PART_4_2} AND NOT i.indisprimary ORDER BY c.relname COLLATE "C"`,
    );
    expect(actual).toEqual([
      "expense_submissions_company_id_source_issue_id_idx (company_id, source_issue_id, submission_id)",
      'files_company_id_issue_id_idx (company_id, issue_id, "position", file_id)',
      'files_company_id_submission_id_idx (company_id, submission_id, "position", file_id)',
      "files_company_id_uploaded_by_created_at_idx (company_id, uploaded_by, created_at)",
      "issue_logs_company_id_created_at_idx (company_id, created_at, issue_id)",
      "issue_logs_company_id_job_id_created_at_idx (company_id, job_id, created_at, issue_id)",
      "issue_logs_company_id_reported_by_created_at_idx (company_id, reported_by, created_at, issue_id)",
      "submission_limit_notices_company_id_first_hit_at_idx (company_id, first_hit_at, notice_id)",
      "submission_limit_notices_key (company_id, account_id, job_id, notice_date, limit_code)",
    ]);
  });

  it("has the specified checks and triggers", async () => {
    expect(
      await lines(`SELECT conname AS line FROM pg_constraint WHERE conrelid IN ${PART_4_2} AND contype = 'c' ORDER BY conname COLLATE "C"`),
    ).toEqual(
      [
        ...["amount", "category", "currency", "description", "direct_reason", "reason"].map((n) => `expense_submissions_${n}`),
        ...["content_type", "observation", "owner", "position", "purpose", "size", "storage_key", "uploaded"].map((n) => `files_${n}`),
        ...["close_reason", "description", "device_id", "resolution_note", "severity", "stamps", "status", "title",
          "type"].map((n) => `issue_logs_${n}`),
        ...["duration", "line_no", "notes"].map((n) => `report_equipment_lines_${n}`),
        ...["description", "line_no", "type"].map((n) => `report_qa_observations_${n}`),
        ...["line_no", "notes", "quantity", "unit"].map((n) => `report_stock_lines_${n}`),
        "report_submissions_summary",
        "submission_limit_notices_code",
      ].map((name) => `${name}_check`),
    );
    const own: Record<string, string[]> = {
      expense_submissions: ["approval_pair", "enforce_rules", "insert_rule"],
      files: ["enforce_rules", "insert_rule"],
      issue_logs: ["enforce_rules"],
      report_equipment_lines: ["insert_rule", "no_update"],
      report_qa_observations: ["insert_rule", "no_update"],
      report_stock_lines: ["insert_rule", "no_update"],
      report_submissions: ["insert_rule", "no_update"],
      submission_limit_notices: ["no_update"],
    };
    expect(
      await lines(`SELECT tgname AS line FROM pg_trigger WHERE tgrelid IN ${PART_4_2} AND NOT tgisinternal ORDER BY tgname COLLATE "C"`),
    ).toEqual(
      TABLES.flatMap((table) => [...own[table]!, "no_delete", "no_truncate"].map((n) => `${table}_${n}`)).sort(),
    );
  });
});

describe("the checks of a report and its lines", () => {
  it.each<[string, unknown]>([
    ["an empty summary", ""],
    ["a padded summary", " a"],
    ["a summary of 2,001", "s".repeat(2001)],
    ["a tab in a summary", "a\tb"],
  ])("refuses %s", async (_name, work_summary) => {
    const w = await world();
    expect((await make(w, "report", { content: { work_summary } })).result).toBe(
      violates("report_submissions_summary_check"),
    );
  });

  it.each<[LineTable, string, Row, string]>([
    ["review.report_stock_lines", "line 0", { line_no: 0 }, "line_no"],
    ["review.report_stock_lines", "line 51", { line_no: 51 }, "line_no"],
    ["review.report_stock_lines", "no quantity", { quantity: "0" }, "quantity"],
    ["review.report_stock_lines", "a negative quantity", { quantity: "-1" }, "quantity"],
    ["review.report_stock_lines", "a quantity that is no number", { quantity: "NaN" }, "quantity"],
    ["review.report_stock_lines", "an empty unit", { unit: "" }, "unit"],
    ["review.report_stock_lines", "a unit of 21", { unit: "u".repeat(21) }, "unit"],
    ["review.report_stock_lines", "an empty note", { notes: "" }, "notes"],
    ["review.report_stock_lines", "a note of 201", { notes: "n".repeat(201) }, "notes"],
    ["review.report_equipment_lines", "line 0", { line_no: 0 }, "line_no"],
    ["review.report_equipment_lines", "line 51", { line_no: 51 }, "line_no"],
    ["review.report_equipment_lines", "no duration", { duration_minutes: 0 }, "duration"],
    ["review.report_equipment_lines", "a note of 201", { notes: "n".repeat(201) }, "notes"],
    ["review.report_qa_observations", "number 0", { observation_no: 0 }, "line_no"],
    ["review.report_qa_observations", "number 51", { observation_no: 51 }, "line_no"],
    ["review.report_qa_observations", "an unknown type", { observation_type: "other" }, "type"],
    ["review.report_qa_observations", "no description", { description: "" }, "description"],
    ["review.report_qa_observations", "a description of 501", { description: "d".repeat(501) }, "description"],
  ])("on %s refuses %s", async (table, _name, change, check) => {
    const w = await world();
    const result = await make(w, "report", { also: (query, id) => insert(query, table, LINES[table](w, id, change)) });
    expect(result.result).toBe(violates(`${table.slice("review.".length)}_${check}_check`));
  });

  it.each<[LineTable, string, string]>([
    ["review.report_stock_lines", "stock_item_id", "itemId"],
    ["review.report_equipment_lines", "asset_id", "assetId"],
  ])("on %s refuses an unknown %s and another company's, by key", async (table, column, held) => {
    const [w, other] = [await world(), await world()];
    for (const id of [randomUUID(), other[held as "itemId" | "assetId"]]) {
      const result = await make(w, "report", { also: (query, row) => insert(query, table, LINES[table](w, row, { [column]: id })) });
      expect(result.result).toBe(`23503 ${table.slice("review.".length)}_${column}_fkey`);
    }
  });

  it("takes the longest of each, in lines", async () => {
    const w = await world();
    const long = (n: number) => `a\n${"b".repeat(n - 2)}`;
    await made(w, "report", {
      content: { work_summary: long(2000) },
      also: async (query, id) => {
        await insert(query, "review.report_stock_lines", stockLine(w, id, { line_no: 50, unit: "u".repeat(20), notes: long(200) }));
        await insert(query, "review.report_equipment_lines", equipmentLine(w, id, { line_no: 50, notes: long(200) }));
        await insert(query, "review.report_qa_observations", observation(w, id, { observation_no: 50, description: long(500) }));
      },
    });
  });
});

describe("the checks of an expense", () => {
  it.each<[string, Row, string]>([
    ["nothing", { amount: "0" }, "amount"],
    ["a negative amount", { amount: "-1" }, "amount"],
    ["an amount that is no number", { amount: "NaN" }, "amount"],
    ["a currency in small letters", { currency: "gbp" }, "currency"],
    ["a currency of two letters", { currency: "GB" }, "currency"],
    ["an unknown category", { category: "food" }, "category"],
    ["no description", { description: "" }, "description"],
    ["a description of 501", { description: "d".repeat(501) }, "description"],
    ["an empty override reason", { receipt_override_reason: "" }, "reason"],
    ["a padded override reason", { receipt_override_reason: " a" }, "reason"],
    ["an override reason of 1,001", { receipt_override_reason: "r".repeat(1001) }, "reason"],
  ])("refuses %s", async (_name, change, check) => {
    const w = await world();
    expect((await make(w, "expense", { content: change })).result).toBe(violates(`expense_submissions_${check}_check`));
  });

  it("takes a penny in another currency, and names only an issue of the company", async () => {
    const [w, other] = [await world(), await world()];
    const own = await issue(w);
    await made(w, "expense", { content: { amount: "0.01", currency: "EUR", source_issue_id: own } });
    const theirs = await issue(other);
    for (const source_issue_id of [theirs, randomUUID()]) {
      expect((await make(w, "expense", { content: { source_issue_id } })).result).toBe(
        "23503 expense_submissions_source_issue_id_fkey",
      );
    }
  });
});

describe("the checks of an issue", () => {
  it.each<[string, Row, string]>([
    ["an unknown type", { issue_type: "weather" }, "type"],
    ["an unknown severity", { severity: "low" }, "severity"],
    ["no title", { title: "" }, "title"],
    ["a title of 101", { title: "t".repeat(101) }, "title"],
    ["a line feed in a title", { title: "a\nb" }, "title"],
    ["no description", { description: "" }, "description"],
    ["a description of 2,001", { description: "d".repeat(2001) }, "description"],
    ["an empty device id", { device_id: "" }, "device_id"],
    ["an unknown status", { status: "new" }, "status"],
  ])("refuses %s", async (_name, change, check) => {
    const w = await world();
    expect(await alone("review.issue_logs", issueRow(w, change))).toBe(violates(`issue_logs_${check}_check`));
  });

  it("asks each status for exactly its stamps", async () => {
    const w = await world();
    const names = ["acknowledged", "in_progress", "resolved", "closed"] as const;
    // Each set as letters: a(cknowledged), p (in progress), r(esolved), c(losed).
    const allowed: Record<Status, string[]> = {
      open: [""],
      acknowledged: ["a"],
      in_progress: ["ap"],
      resolved: ["ar", "apr"],
      closed: ["c", "ac", "arc", "aprc"],
    };
    for (const status of STATUSES) {
      for (let mask = 0; mask < 16; mask += 1) {
        const chosen = names.filter((_, i) => mask & (1 << i));
        const letters = chosen.map((n) => ({ acknowledged: "a", in_progress: "p", resolved: "r", closed: "c" })[n]).join("");
        const close_reason = chosen.includes("closed") && !chosen.includes("resolved") ? REASON : null;
        const result = await alone("review.issue_logs", issueRow(w, { status, close_reason, ...stamps(w, ...chosen) }));
        expect.soft(result, `${status} ${letters}`).toBe(
          allowed[status].includes(letters) ? "accepted" : violates("issue_logs_stamps_check"),
        );
      }
    }
    for (const half of [{ acknowledged_at: AT }, { acknowledged_by: w.managerId }]) {
      expect.soft(await alone("review.issue_logs", issueRow(w, { status: "acknowledged", ...half }))).toBe(
        violates("issue_logs_stamps_check"),
      );
    }
  });

  it("asks a reason exactly of a close with no resolution, and takes a note only with one", async () => {
    const w = await world();
    const unresolved = { status: "closed", ...stamps(w, "closed") };
    const resolved = standing(w).closed;
    const cases: [Row, string][] = [
      [unresolved, "close_reason"],
      [{ ...unresolved, close_reason: "123456789" }, "close_reason"],
      [{ ...unresolved, close_reason: "r".repeat(1001) }, "close_reason"],
      [{ ...resolved, close_reason: REASON }, "close_reason"],
      [{ close_reason: REASON }, "close_reason"],
      [{ resolution_note: "Done" }, "resolution_note"],
      [{ ...standing(w).resolved, resolution_note: "" }, "resolution_note"],
      [{ ...standing(w).resolved, resolution_note: "n".repeat(2001) }, "resolution_note"],
    ];
    for (const [change, check] of cases) {
      expect.soft(await alone("review.issue_logs", issueRow(w, change)), check).toBe(violates(`issue_logs_${check}_check`));
    }
    await issue(w, { ...unresolved, close_reason: "1234567890" });
    await issue(w, { ...standing(w).resolved, resolution_note: "n".repeat(2000) });
  });
});

describe("the code lists of the checks are those of the domain", () => {
  it("takes every issue type, severity, expense category and observation type", async () => {
    const w = await world();
    for (const issue_type of ISSUE_TYPES) await issue(w, { issue_type });
    for (const severity of SEVERITIES) await issue(w, { severity });
    for (const category of EXPENSE_CATEGORIES) await made(w, "expense", { content: { category } });
    await made(w, "report", {
      also: async (query, id) => {
        for (const [i, observation_type] of OBSERVATION_TYPES.entries()) {
          await insert(query, "review.report_qa_observations", observation(w, id, { observation_no: i + 1, observation_type }));
        }
      },
    });
  });
});

describe("the text rules", () => {
  it("takes a line feed in the long texts", async () => {
    const w = await world();
    const text = "First line\nsecond line";
    await issue(w, { description: text });
    await issue(w, { ...standing(w).resolved, resolution_note: text });
    await issue(w, { status: "closed", ...stamps(w, "closed"), close_reason: text });
    await made(w, "expense", { content: { description: text, receipt_override_reason: text } });
  });

  it.each<[string, number, boolean, string, (w: World, value: string) => Promise<string>]>([
    ["a title", 100, false, "issue_logs_title_check", (w, title) => alone("review.issue_logs", issueRow(w, { title }))],
    ["a device id", 100, false, "issue_logs_device_id_check", (w, device_id) => alone("review.issue_logs", issueRow(w, { device_id }))],
    ["a unit", 20, false, "report_stock_lines_unit_check", async (w, unit) =>
      (await make(w, "report", { also: (query, id) => insert(query, "review.report_stock_lines", stockLine(w, id, { unit })) })).result],
    ["a stock note", 200, true, "report_stock_lines_notes_check", async (w, notes) =>
      (await make(w, "report", { also: (query, id) => insert(query, "review.report_stock_lines", stockLine(w, id, { notes })) })).result],
    ["an equipment note", 200, true, "report_equipment_lines_notes_check", async (w, notes) =>
      (await make(w, "report", { also: (query, id) => insert(query, "review.report_equipment_lines", equipmentLine(w, id, { notes })) }))
        .result],
  ])("holds %s to its rule", async (_name, max, lineFeeds, constraint, write) => {
    const w = await world();
    const bad = [" a", "a ", "a\tb", "a\u0007b", "a\u0085b", "a\u2028b", "x".repeat(max + 1)];
    if (!lineFeeds) bad.push("a\nb");
    for (const value of bad) expect.soft(await write(w, value), JSON.stringify(value)).toBe(violates(constraint));
    expect.soft(await write(w, "x".repeat(max))).toBe("accepted");
    if (lineFeeds) expect.soft(await write(w, "a\nb")).toBe("accepted");
  });
});

describe("an issue moves only as §4.2 allows", () => {
  const moves = () => refused("an issue cannot change its status like this");

  /** What a change to each status writes. */
  const to = (w: World, target: Status, from: Status): Row => {
    if (target === "open") return { status: "open" };
    if (target === "closed") {
      return { status: "closed", ...stamps(w, "closed"), ...(from === "resolved" ? {} : { close_reason: REASON }) };
    }
    return { status: target, ...stamps(w, target) };
  };

  it("takes each listed change and no other", async () => {
    const w = await world();
    const listed = [
      "open acknowledged", "acknowledged in_progress", "acknowledged resolved", "in_progress resolved",
      "resolved closed", "open closed", "acknowledged closed",
    ];
    for (const from of STATUSES) {
      for (const target of STATUSES) {
        const id = await issue(w, standing(w)[from]);
        const expected = listed.includes(`${from} ${target}`)
          ? "accepted"
          : from === "closed"
            ? refused("a closed issue cannot change")
            : moves();
        expect.soft(await changeIssue(id, to(w, target, from)), `${from} ${target}`).toBe(expected);
      }
    }
  });

  it("changes no content and no earlier stamp", async () => {
    const w = await world();
    const kept = refused("the content and earlier stamps of an issue cannot change");
    const id = await issue(w, standing(w).acknowledged);
    const next = to(w, "in_progress", "acknowledged");
    for (const change of [{ title: "Other" }, { severity: "critical" }, { acknowledged_at: new Date() }, { site_id: randomUUID() }]) {
      expect.soft(await changeIssue(id, { ...next, ...change })).toBe(kept);
    }
    // A stamp the change does not set.
    expect.soft(await changeIssue(id, { ...next, ...stamps(w, "resolved") })).toBe(kept);
    const resolved = await issue(w, standing(w).resolved);
    expect.soft(await changeIssue(resolved, { resolution_note: "Added later" })).toBe(moves());
  });
});

describe("content is written with its new header", () => {
  const belongs = refused("this content does not belong to a new submission of its type");

  it.each(Object.keys(LINES) as LineTable[])("writes %s only in the transaction of a pending report", async (table) => {
    const w = await world();
    const row = LINES[table];
    expect.soft(await alone(table, row(w, randomUUID()))).toBe(belongs);
    const report = await made(w, "report");
    expect.soft(await alone(table, row(w, report.id))).toBe(belongs);
    const expense = await make(w, "expense", { also: (query, id) => insert(query, table, row(w, id)) });
    expect.soft(expense.result).toBe(belongs);
    const decided = await make(w, "report", {
      also: async (query, id) => {
        await query(...set("submissions", "submission_id", id, opened(w)));
        await query(...set("submissions", "submission_id", id, approved(w)));
        await insert(query, table, row(w, id));
      },
    });
    expect.soft(decided.result).toBe(belongs);
  });

  it("writes a report's summary and an expense only for a header of its kind, then and pending", async () => {
    const w = await world();
    for (const [kind, other] of [["report", "expense"], ["expense", "report"]] as const) {
      const first = await made(w, kind);
      expect.soft(await alone(contentTable(kind), content(w, randomUUID(), kind))).toBe(belongs);
      expect.soft(await alone(contentTable(kind), content(w, first.id, kind))).toBe(belongs);
      const wrong = await make(w, other, { also: (query, id) => insert(query, contentTable(kind), content(w, id, kind)) });
      expect.soft(wrong.result).toBe(belongs);
    }
    const born = await make(w, "expense", {
      header: { status: "approved", decided_at: AT, decided_by: w.managerId, decided_xact: "1" },
    });
    expect.soft(born.result).toBe(belongs);
  });

  it("declares a file only with its new submission or issue", async () => {
    const w = await world();
    const only = refused("a file is declared only with its new submission or issue");
    const report = await made(w, "report", { also: (query, id) => insert(query, "review.files", file(w, { submission_id: id })) });
    expect.soft(await alone("review.files", file(w, { submission_id: report.id }))).toBe(only);
    const id = await issue(w);
    const photo = { purpose: "issue_photo" };
    expect.soft(await alone("review.files", file(w, { issue_id: id }, photo))).toBe(only);
    expect.soft(await alone("review.files", file(w, {}))).toBe(only);
    const decided = await make(w, "report", {
      also: async (query, newId) => {
        await query(...set("submissions", "submission_id", newId, withdrawn));
        await insert(query, "review.files", file(w, { submission_id: newId }));
      },
    });
    expect.soft(decided.result).toBe(only);
    const row = issueRow(w, standing(w).acknowledged);
    expect
      .soft(
        await together(async (query) => {
          await insert(query, "review.issue_logs", row);
          await insert(query, "review.files", file(w, { issue_id: row.issue_id }, photo));
        }),
      )
      .toBe(only);
  });
});

/** An issue with one declared photo. */
async function issueWithPhoto(w: World) {
  const row = issueRow(w);
  const photo = file(w, { issue_id: row.issue_id }, { purpose: "issue_photo" });
  expect(
    await together(async (query) => {
      await insert(query, "review.issue_logs", row);
      await insert(query, "review.files", photo);
    }),
  ).toBe("accepted");
  return { id: row.issue_id as string, fileId: photo.file_id as string };
}

describe("the checks and keys of a file", () => {
  /** A file of a new report that has one observation. */
  const declare = async (w: World, change: Row) =>
    (
      await make(w, "report", {
        also: async (query, id) => {
          await insert(query, "review.report_qa_observations", observation(w, id));
          await insert(query, "review.files", file(w, { submission_id: id }, change));
        },
      })
    ).result;

  it("takes each purpose with its type and number", async () => {
    const w = await world();
    for (const change of [
      {}, { content_type: "image/png", byte_size: 10_485_760 }, { byte_size: 1 }, { purpose: "qa_photo", observation_no: 1 },
      { purpose: "receipt", content_type: "application/pdf" },
    ]) {
      expect.soft(await declare(w, change), JSON.stringify(change)).toBe("accepted");
    }
  });

  it.each<[string, Row, string]>([
    ["an unknown purpose", { purpose: "logo" }, "purpose"],
    ["an issue photo of a submission", { purpose: "issue_photo" }, "purpose"],
    ["another type", { content_type: "image/gif" }, "content_type"],
    ["a PDF photo", { content_type: "application/pdf" }, "content_type"],
    ["no bytes", { byte_size: 0 }, "size"],
    ["more than 10 MiB", { byte_size: 10_485_761 }, "size"],
    ["a number on a report photo", { observation_no: 1 }, "observation"],
    ["a QA photo with no number", { purpose: "qa_photo" }, "observation"],
    ["a time with no key", { uploaded_at: AT }, "uploaded"],
  ])("refuses %s", async (_name, change, check) => {
    expect(await declare(await world(), change)).toBe(violates(`files_${check}_check`));
  });

  it("holds one owner, and the observation and the id to the company", async () => {
    const w = await world();
    const issueId = await issue(w);
    expect.soft(await declare(w, { issue_id: issueId, purpose: "issue_photo" })).toBe(violates("files_owner_check"));
    expect.soft(await declare(w, { purpose: "qa_photo", observation_no: 2 })).toBe("23503 files_observation_fkey");
    const fileId = randomUUID();
    expect.soft(await declare(w, { file_id: fileId })).toBe("accepted");
    expect.soft(await declare(w, { file_id: fileId })).toBe("23505 files_pkey");
    expect.soft(await declare(await world(), { file_id: fileId })).toBe("accepted");
  });

  it("is only marked as arrived, once, while its owner takes it", async () => {
    const w = await world();
    const key = keyOf(w);
    const arrive = (id: string, change: Row = { storage_key: key, uploaded_at: AT }) =>
      update("files", "file_id", id, change);
    const once = refused("a file is only marked as arrived, and once");
    const late = refused("no file arrives for a decided submission or a closed issue");
    const declared = async () => {
      const fileId = randomUUID();
      const report = await made(w, "report", {
        also: (query, id) => insert(query, "review.files", file(w, { submission_id: id }, { file_id: fileId })),
      });
      return { fileId, reportId: report.id };
    };
    const first = await declared();
    expect.soft(await arrive(first.fileId, { byte_size: 5 })).toBe(once);
    expect.soft(await arrive(first.fileId, { storage_key: key, uploaded_at: AT, erased_at: AT })).toBe(once);
    expect.soft(await arrive(first.fileId, { storage_key: key })).toBe(violates("files_uploaded_check"));
    expect.soft(await arrive(first.fileId)).toBe("accepted");
    expect.soft(await arrive(first.fileId, { storage_key: keyOf(w), uploaded_at: AT })).toBe(once);
    expect.soft(await arrive(first.fileId, { storage_key: null, uploaded_at: null })).toBe(once);
    const second = await declared();
    expect.soft(await changeHeader(second.reportId, withdrawn)).toBe("accepted");
    expect.soft(await arrive(second.fileId)).toBe(late);
    const photo = await issueWithPhoto(w);
    expect.soft(await changeIssue(photo.id, { status: "closed", close_reason: REASON, ...stamps(w, "closed") })).toBe(
      "accepted",
    );
    expect.soft(await arrive(photo.fileId)).toBe(late);
    const open = await issueWithPhoto(w);
    expect.soft(await arrive(open.fileId)).toBe("accepted");
  });
});

describe("an expense gains its override reason inside its approval", () => {
  const reason = (id: string, value: unknown = "No receipt was given"): [string, unknown[]] =>
    set("expense_submissions", "submission_id", id, { receipt_override_reason: value });
  const only = refused("an expense only gains its receipt override reason, and once");

  it("takes it with the approval, and not without one", async () => {
    const w = await world();
    const { id } = await made(w, "expense");
    expect.soft(await outcome(...reason(id))).toBe(refused("a receipt override reason is written only inside its approval"));
    expect.soft(await changeHeader(id, opened(w))).toBe("accepted");
    expect
      .soft(
        await together(async (query) => {
          await query(...reason(id));
          await query(...set("submissions", "submission_id", id, approved(w)));
        }),
      )
      .toBe("accepted");
    expect.soft(await outcome(...reason(id, "Another reason"))).toBe(refused("a decided or withdrawn expense cannot change"));
  });

  it("changes nothing else, and the reason only from none", async () => {
    const w = await world();
    const { id } = await made(w, "expense");
    expect.soft(await outcome(...reason(id, null))).toBe(only);
    expect.soft(await update("expense_submissions", "submission_id", id, { amount: "1.00" })).toBe(only);
    expect
      .soft(
        await together(async (query) => {
          await query(...reason(id));
          await query(...reason(id, "Another reason"));
        }),
      )
      .toBe(only);
  });
});

/** One row in each table of part 4.2. */
async function everything() {
  const w = await world();
  const report = await made(w, "report", {
    also: async (query, id) => {
      for (const [table, row] of Object.entries(LINES)) await insert(query, table, row(w, id));
      await insert(query, "review.files", file(w, { submission_id: id }));
    },
  });
  await made(w, "expense");
  await add("review.submission_limit_notices", {
    company_id: w.companyId, notice_id: randomUUID(), account_id: w.workerId, job_id: w.jobId,
    notice_date: "2026-03-02", limit_code: "items_day",
  });
  await issue(w);
  return { w, report };
}

describe("rows that stay as written", () => {
  it("updates no report content and no limit notice", async () => {
    const { w } = await everything();
    for (const [table, column] of [
      ["report_submissions", "work_summary"], ["report_stock_lines", "notes"], ["report_equipment_lines", "notes"],
      ["report_qa_observations", "description"], ["submission_limit_notices", "limit_code"],
    ] as const) {
      expect
        .soft(await outcome(`UPDATE review.${table} SET ${column} = ${column} WHERE company_id = $1`, [w.companyId]))
        .toBe(refused(`rows of review.${table} never change`));
    }
  });

  it.each(TABLES)("deletes and truncates nothing from %s, for the owner too", async (table) => {
    const { w } = await everything();
    const never = refused(`rows of review.${table} are never deleted`);
    expect.soft(await outcome(`DELETE FROM review.${table} WHERE company_id = $1`, [w.companyId])).toBe(never);
    expect.soft(await outcome(`TRUNCATE review.${table} CASCADE`)).toBe(never);
  });
});

describe("the limit notices' checks and key", () => {
  it("takes each limit once for an account, job and day", async () => {
    const w = await world();
    const notice = (change: Row = {}): Row => ({
      company_id: w.companyId, notice_id: randomUUID(), account_id: w.workerId, job_id: w.jobId,
      notice_date: "2026-03-02", limit_code: "items_day", ...change,
    });
    for (const limit_code of ["items_day", "items_week", "job_items_day", "job_items_week", "files_day", "files_week",
      "bytes_day", "bytes_week"]) {
      await add("review.submission_limit_notices", notice({ limit_code }));
    }
    await add("review.submission_limit_notices", notice({ notice_date: "2026-03-03" }));
    expect.soft(await alone("review.submission_limit_notices", notice())).toBe("23505 submission_limit_notices_key");
    expect.soft(await alone("review.submission_limit_notices", notice({ limit_code: "items" }))).toBe(
      violates("submission_limit_notices_code_check"),
    );
    expect.soft(await alone("review.submission_limit_notices", notice({ account_id: randomUUID() }))).toBe(
      "23503 submission_limit_notices_account_id_fkey",
    );
  });
});

describe("the repositories, as ledger_app", () => {
  const asApp = <T>(w: World, work: (uow: UnitOfWork) => Promise<T>) =>
    createUnitOfWorkRunner({ pool: pools.app }).run(
      "review_centre",
      createSystemContext(w.companyId, "review-content-test"),
      work,
    );

  const declared = (change: Partial<NewFile> = {}): NewFile => ({
    fileId: randomUUID(), purpose: "report_photo", observationNo: null, position: 1, contentType: "image/jpeg",
    byteSize: 100, copiedFromFileId: null, storageKey: null, uploadedAt: null, ...change,
  });
  const headerOf = (w: World) => ({
    submissionId: randomUUID(), jobId: w.jobId, submitterId: w.workerId, requiresCeo: false, rejectedSubmissionRef: null,
    capturedAt: AT, offlineQueued: true, deviceId: "phone", arrivedLate: false, workOf: null,
    isDirect: false,
  });
  const reportOf = async (w: World, change: Partial<NewReport> = {}): Promise<NewReport> => ({
    ...headerOf(w),
    shiftId: await shift(w),
    workSummary: "Rewired\nthe lobby",
    stockLines: [
      { stockItemId: w.itemId, quantity: "2.500", unit: "m", notes: null },
      { stockItemId: w.itemId, quantity: "1.000", unit: "each", notes: "Spare" },
    ],
    equipmentLines: [{ assetId: w.assetId, durationMinutes: 45, notes: null }],
    observations: [{ observationType: "safety", description: "Loose rail" }],
    files: [declared({ purpose: "qa_photo", observationNo: 1, position: 2 }), declared({ position: 1 })],
    ...change,
  });
  const headers = (id: string) => rows("SELECT * FROM review.submissions WHERE submission_id = $1", [id]);

  it("writes a report with its lines and files and reads it back, once", async () => {
    const w = await world();
    const report = await reportOf(w);
    expect(await asApp(w, (uow) => reportRepository.insertReport(uow, report))).toBe("inserted");
    expect(await headers(report.submissionId)).toEqual([
      expect.objectContaining({
        submission_type: "report", shift_id: report.shiftId, status: "pending_review", captured_at: AT,
        offline_queued: true, device_id: "phone", requires_ceo: false,
      }),
    ]);
    expect(await asApp(w, (uow) => reportRepository.findReport(uow, report.submissionId))).toEqual({
      workSummary: report.workSummary,
      stockLines: report.stockLines,
      equipmentLines: report.equipmentLines,
      observations: report.observations,
    });
    const files = await asApp(w, (uow) => fileRepository.listForSubmission(uow, report.submissionId));
    expect(files).toEqual(
      [report.files[1]!, report.files[0]!].map((f) => ({
        ...f, submissionId: report.submissionId, issueId: null, uploadedBy: w.workerId, createdAt: expect.any(Date),
      })),
    );
    // The same id, and another report of the same shift: nothing written, and no error.
    expect(await asApp(w, (uow) => reportRepository.insertReport(uow, report))).toBe("id_taken");
    const second = await reportOf(w, { shiftId: report.shiftId });
    expect(await asApp(w, (uow) => reportRepository.insertReport(uow, second))).toBe("id_taken");
    expect(await headers(second.submissionId)).toEqual([]);
  });

  it("says when a file id is in use, and the caller's unit takes everything back", async () => {
    const w = await world();
    const first = await reportOf(w);
    await asApp(w, (uow) => reportRepository.insertReport(uow, first));
    const again = await reportOf(w, {
      files: [declared(), declared({ fileId: first.files[0]!.fileId, position: 2 })],
      observations: [],
    });
    let result: string | undefined;
    await expect(
      asApp(w, async (uow) => {
        result = await reportRepository.insertReport(uow, again);
        throw new Error("rolled back");
      }),
    ).rejects.toThrow("rolled back");
    expect(result).toBe("file_id_taken");
    expect(await headers(again.submissionId)).toEqual([]);
  });

  it("writes an issue and an expense that names it, and reads both back", async () => {
    const w = await world();
    const reported: NewIssue = {
      issueId: randomUUID(), jobId: w.jobId, siteId: w.siteId, reportedBy: w.workerId, issueType: "access",
      severity: "safety", title: "Gate", description: "Locked", costRequest: true, capturedAt: AT, offlineQueued: true,
      deviceId: "phone", assignmentRemovedAt: AT, files: [declared({ purpose: "issue_photo" })],
    };
    expect(await asApp(w, (uow) => issueRepository.insertIssue(uow, reported))).toBe("inserted");
    expect(await asApp(w, (uow) => issueRepository.insertIssue(uow, reported))).toBe("id_taken");
    const { files, ...facts } = reported;
    expect(await asApp(w, (uow) => issueRepository.findIssue(uow, reported.issueId))).toEqual({
      ...facts, status: "open", createdAt: expect.any(Date), acknowledgedAt: null, acknowledgedBy: null,
      inProgressAt: null, inProgressBy: null, resolvedAt: null, resolvedBy: null, resolutionNote: null,
      closedAt: null, closedBy: null, closeReason: null,
    });
    expect(await asApp(w, (uow) => fileRepository.listForIssue(uow, reported.issueId))).toEqual([
      expect.objectContaining({ fileId: files[0]!.fileId, issueId: reported.issueId, submissionId: null }),
    ]);

    const expense: NewExpense = {
      ...headerOf(w), requiresCeo: true, amount: "501.00", currency: "EUR", category: "materials",
      dateIncurred: "2026-03-02", description: "Cable", billableToClient: true, sourceIssueId: reported.issueId,
      assignmentRemovedAt: null, directReason: null, files: [declared({ purpose: "receipt", contentType: "application/pdf" })],
    };
    expect(await asApp(w, (uow) => expenseRepository.insertExpense(uow, expense))).toBe("inserted");
    expect(await asApp(w, (uow) => expenseRepository.findExpense(uow, expense.submissionId))).toEqual({
      amount: "501.00", currency: "EUR", category: "materials", dateIncurred: "2026-03-02", description: "Cable",
      billableToClient: true, sourceIssueId: reported.issueId, assignmentRemovedAt: null, receiptOverrideReason: null, directReason: null,
    });
    expect(await headers(expense.submissionId)).toEqual([
      expect.objectContaining({ submission_type: "expense", shift_id: null, requires_ceo: true }),
    ]);
  });

  it("keeps one notice for a limit", async () => {
    const w = await world();
    const notice = (limitCode: "items_day" | "files_day") => ({
      noticeId: randomUUID(), accountId: w.workerId, jobId: w.jobId, limitCode,
    });
    const first = notice("items_day");
    await asApp(w, (uow) => limitNoticeRepository.recordNotice(uow, first));
    await asApp(w, (uow) => limitNoticeRepository.recordNotice(uow, notice("items_day")));
    const later = notice("files_day");
    await asApp(w, (uow) => limitNoticeRepository.recordNotice(uow, later));
    const today = new Date().toISOString().slice(0, 10);
    const stored = await asApp(w, async (uow) =>
      (await uow.tx.execute(
        sql`SELECT notice_id AS "noticeId", account_id AS "accountId", job_id AS "jobId", limit_code AS "limitCode",
                   notice_date::text AS "noticeDate"
              FROM review.submission_limit_notices
             WHERE company_id = ${w.companyId}
             ORDER BY first_hit_at DESC`,
      )).rows,
    );
    expect(stored).toEqual([later, first].map((n) => ({ ...n, noticeDate: today })));
  });

  const issueOf = (w: World, change: Partial<NewIssue> = {}): NewIssue => ({
    issueId: randomUUID(), jobId: w.jobId, siteId: w.siteId, reportedBy: w.workerId, issueType: "access",
    severity: "safety", title: "Gate", description: "Locked", costRequest: false, capturedAt: null,
    offlineQueued: false, deviceId: null, assignmentRemovedAt: null, files: [declared({ purpose: "issue_photo" })],
    ...change,
  });
  const expenseOf = (w: World, change: Partial<NewExpense> = {}): NewExpense => ({
    ...headerOf(w), amount: "1.00", currency: "GBP", category: "travel", dateIncurred: "2026-03-02",
    description: "Bus", billableToClient: false, sourceIssueId: null, assignmentRemovedAt: null, directReason: null,
    files: [declared({ purpose: "receipt" })], ...change,
  });

  it("reads nothing of another company", async () => {
    const [w, other] = [await world(), await world()];
    const report = await reportOf(w);
    const expense = expenseOf(w);
    const reported = issueOf(w);
    await asApp(w, async (uow) => {
      expect(await reportRepository.insertReport(uow, report)).toBe("inserted");
      expect(await expenseRepository.insertExpense(uow, expense)).toBe("inserted");
      expect(await issueRepository.insertIssue(uow, reported)).toBe("inserted");
      await limitNoticeRepository.recordNotice(uow, {
        noticeId: randomUUID(), accountId: w.workerId, jobId: w.jobId, limitCode: "items_day",
      });
    });
    const read = (of: World) =>
      asApp(of, async (uow) => [
        await reportRepository.findReport(uow, report.submissionId),
        await expenseRepository.findExpense(uow, expense.submissionId),
        await issueRepository.findIssue(uow, reported.issueId),
        await fileRepository.listForSubmission(uow, report.submissionId),
        await fileRepository.listForIssue(uow, reported.issueId),
        await warningRepository.listNoticedLimits(uow),
      ]);
    expect((await read(w)).map((found) => (Array.isArray(found) ? found.length : found === null ? 0 : 1))).toEqual([
      1, 1, 1, 2, 1, 1,
    ]);
    expect(await read(other)).toEqual([null, null, null, [], [], []]);
  });

  it("lists a job's open safety and critical problems, oldest first, and no other (D-40)", async () => {
    const [w, other] = [await world(), await world()];
    const elsewhere = randomUUID();
    await add("operational.jobs", {
      company_id: w.companyId, job_id: elsewhere, client_id: w.clientId, site_id: w.siteId, title: "Other",
      assigned_pm_id: w.managerId, scheduled_date: "2026-03-01", created_by: w.managerId,
    });
    const at = (minute: number) => new Date(AT.getTime() + minute * 60_000);
    const later = await issue(w, { severity: "safety", created_at: at(2) });
    const first = await issue(w, { severity: "critical", created_at: at(1) });
    await issue(w, { severity: "operational" });
    await issue(w, { severity: "informational" });
    for (const status of STATUSES.filter((s) => s !== "open")) {
      await issue(w, { severity: "critical", ...standing(w)[status] });
    }
    await issue(w, { severity: "safety", job_id: elsewhere });
    const read = (of: World, jobId: string) =>
      asApp(of, (uow) => issueRepository.listUnacknowledgedSerious(uow, jobId));
    expect(await read(w, w.jobId)).toEqual([first, later]);
    expect(await read(other, w.jobId)).toEqual([]);
  });

  it("filters the sender's problems by the status their view reads at the same clock, at the border", async () => {
    const w = await world();
    // Microseconds past the millisecond: the domain does not see them, so the filter must not either.
    const resolvedAt = "2026-03-02T09:00:00.123999Z";
    const issueId = await issue(w, { ...standing(w).resolved, resolved_at: resolvedAt });
    const border = new Date("2026-03-02T09:00:00.123Z").getTime() + RESOLVED_ISSUE_OPEN_MS;
    for (const [now, reads] of [
      [new Date(border), "resolved"],
      [new Date(border + 1), "closed"],
    ] as const) {
      const listed = (status: "resolved" | "closed" | null) =>
        asApp(w, (uow) =>
          mineRepository.listIssues(uow, w.workerId, { status, now, jobId: null }, null, 5),
        ).then((found) => found.map((row) => row.issueId));
      const [row] = await asApp(w, (uow) =>
        mineRepository.listIssues(uow, w.workerId, { status: null, now, jobId: null }, null, 5),
      );
      expect(issueStatusAt(row!, now)).toBe(reads);
      expect([await listed("resolved"), await listed("closed")]).toEqual(
        reads === "resolved" ? [[issueId], []] : [[], [issueId]],
      );
    }
  });

  it("takes a position from 1", async () => {
    const w = await world();
    const report = await reportOf(w, { observations: [], files: [declared({ position: 0 })] });
    expect(await attempt(() => asApp(w, (uow) => reportRepository.insertReport(uow, report)))).toBe(
      violates("files_position_check"),
    );
  });

  it("takes only the company's own final key for an arrived file", async () => {
    const w = await world();
    const report = await reportOf(w);
    await asApp(w, (uow) => reportRepository.insertReport(uow, report));
    const arrive = (key: string) =>
      attempt(() =>
        asApp(w, (uow) =>
          uow.tx.execute(
            sql`UPDATE review.files SET storage_key = ${key}, uploaded_at = clock_timestamp()
                 WHERE file_id = ${report.files[0]!.fileId}`,
          ),
        ),
      );
    const id = randomUUID();
    for (const key of [
      "", "../../x", `${randomUUID()}/files/${id}`, `${w.companyId}/incoming/${id}`, `${w.companyId}/files/${id}\n`,
      `${w.companyId}/files/${id.toUpperCase()}`, `${w.companyId}/files/${id}/x`, `x/${w.companyId}/files/${id}`,
      `${w.companyId}/files/`,
    ]) {
      expect.soft(await arrive(key), JSON.stringify(key)).toBe(violates("files_storage_key_check"));
    }
    expect(await arrive(`${w.companyId}/files/${id}`)).toBe("accepted");
  });

  it("lets only the sender be the uploader", async () => {
    const [w, other] = [await world(), await world()];
    const refusal = refused("a file is uploaded by whoever sent its submission or issue");
    for (const uploadedBy of [w.managerId, other.workerId]) {
      const report = await reportOf(w, { observations: [], files: [] });
      const reported = issueOf(w, { files: [] });
      expect.soft(
        await attempt(() =>
          asApp(w, async (uow) => {
            await reportRepository.insertReport(uow, report);
            await insertFiles(uow, { submissionId: report.submissionId, issueId: null, uploadedBy }, [declared()]);
          }),
        ),
      ).toBe(refusal);
      expect.soft(
        await attempt(() =>
          asApp(w, async (uow) => {
            await issueRepository.insertIssue(uow, reported);
            const owner = { submissionId: null, issueId: reported.issueId, uploadedBy };
            await insertFiles(uow, owner, [declared({ purpose: "issue_photo" })]);
          }),
        ),
      ).toBe(refusal);
    }
  });

  /** A rejected report with one arrived file and one that never arrived, and how to correct it. */
  async function rejectedReport(w: World) {
    const first = await reportOf(w, { observations: [], files: [declared(), declared({ position: 2 })] });
    await asApp(w, (uow) => reportRepository.insertReport(uow, first));
    const [arrived, absent] = first.files as [NewFile, NewFile];
    const key = keyOf(w);
    expect(await update("files", "file_id", arrived.fileId, { storage_key: key, uploaded_at: AT })).toBe("accepted");
    expect(
      await together(async (query) => {
        await insert(query, "review.rejections", {
          company_id: w.companyId, submission_id: first.submissionId, reason: "The times are wrong",
        });
        await query(...set("submissions", "submission_id", first.submissionId, {
          status: "rejected", decided_at: AT, decided_by: w.managerId,
        }));
      }),
    ).toBe("accepted");
    const carried = (change: Partial<NewFile> = {}) =>
      declared({ copiedFromFileId: arrived.fileId, storageKey: key, uploadedAt: AT, ...change });
    const correct = async (files: NewFile[]) => {
      const next = await reportOf(w, {
        shiftId: first.shiftId, rejectedSubmissionRef: first.submissionId, observations: [], files,
      });
      return attempt(() => asApp(w, (uow) => reportRepository.insertReport(uow, next)));
    };
    return { arrived, absent, key, carried, correct };
  }

  it("bears a key exactly with a carried file, of an arrived file of the report being corrected", async () => {
    const [w, other] = [await world(), await world()];
    const unpaired = refused("a file is born with a key exactly when it is carried");
    const source = refused("a carried file is an arrived file of the submission being corrected");
    const { absent, key, carried, correct } = await rejectedReport(w);
    const theirs = await rejectedReport(other);
    const elsewhere = await rejectedReport(w);
    for (const [name, file, expected] of [
      ["a key and no source", carried({ copiedFromFileId: null }), unpaired],
      ["a source and no key", declared({ copiedFromFileId: randomUUID() }), unpaired],
      ["no such source", carried({ copiedFromFileId: randomUUID() }), source],
      ["a source that never arrived", carried({ copiedFromFileId: absent.fileId }), source],
      ["another key", carried({ storageKey: keyOf(w) }), source],
      ["another type", carried({ contentType: "image/png" }), source],
      ["another size", carried({ byteSize: 101 }), source],
      ["a file of another report", carried({ copiedFromFileId: elsewhere.arrived.fileId, storageKey: elsewhere.key }), source],
      ["a file of another company", carried({ copiedFromFileId: theirs.arrived.fileId, storageKey: theirs.key }), source],
    ] as const) {
      expect.soft(await correct([file]), name).toBe(expected);
    }
    // Carrying needs a predecessor: neither a first report nor an issue has one.
    const fresh = await reportOf(w, { observations: [], files: [carried()] });
    expect.soft(await attempt(() => asApp(w, (uow) => reportRepository.insertReport(uow, fresh)))).toBe(source);
    const reported = issueOf(w, { files: [carried({ purpose: "issue_photo" })] });
    expect.soft(await attempt(() => asApp(w, (uow) => issueRepository.insertIssue(uow, reported)))).toBe(source);
    expect.soft(await correct([carried(), declared({ position: 2 })])).toBe("accepted");
    expect((await rows("SELECT 1 FROM review.files WHERE storage_key = $1", [key])).length).toBe(2);
  });

  it("holds an issue to a site of the company", async () => {
    const [w, other] = [await world(), await world()];
    for (const siteId of [randomUUID(), other.siteId]) {
      expect(await attempt(() => asApp(w, (uow) => issueRepository.insertIssue(uow, issueOf(w, { siteId, files: [] }))))).toBe(
        "23503 issue_logs_site_id_fkey",
      );
    }
  });
});
