import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppError } from "../../../platform/index";
import {
  createSystemContext,
  createTestPools,
  createUnitOfWorkRunner,
  seedCompanies,
  type TestPools,
  type UnitOfWork,
} from "../../../platform/testing/index";

// The catalogue, checks, keys, triggers and flows of part 4.1's tables (§3.2 to §3.4, §3.7, §3.11,
// §3.11a, §3.12). Rows are written as the owner, whom no grant stops; the flows of the use cases run
// as ledger_app. The privileges are in grants.db.test.ts.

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

async function add(table: string, row: Row): Promise<void> {
  expect.soft(await outcome(insertText(table, row), Object.values(row)), table).toBe("accepted");
}

const START = new Date("2026-03-02T08:00:00Z");
const END = new Date("2026-03-02T16:00:00Z");

/** A company with a manager and two workers assigned to one job. */
async function world() {
  const [companyId, managerId, workerId, otherId, clientId, siteId] = Array.from({ length: 6 }, () => randomUUID()) as [
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  await seedCompanies(pools.owner, companyId);
  for (const userId of [managerId, workerId, otherId]) {
    await add("identity.users", { company_id: companyId, user_id: userId, display_name: "Ada" });
  }
  await add("operational.clients", { company_id: companyId, client_id: clientId, name: "A", created_by: managerId });
  await add("operational.sites", {
    company_id: companyId, site_id: siteId, client_id: clientId, name: "D", address_street: "S", address_city: "C",
    address_postcode: "P", address_country: "GB", site_type: "other", created_by: managerId,
  });
  for (const userId of [workerId, otherId]) {
    await add("operational.worker_profiles", {
      company_id: companyId, user_id: userId, classification: "employee", created_by: managerId,
    });
  }
  const job = async () => {
    const jobId = randomUUID();
    await add("operational.jobs", {
      company_id: companyId, job_id: jobId, client_id: clientId, site_id: siteId, title: "Clean",
      assigned_pm_id: managerId, scheduled_date: "2026-03-01", created_by: managerId,
    });
    const assignments: Record<string, string> = {};
    for (const userId of [workerId, otherId]) {
      assignments[userId] = randomUUID();
      await add("operational.job_assignments", {
        company_id: companyId, assignment_id: assignments[userId], job_id: jobId, worker_id: userId,
        assigned_by: managerId,
      });
    }
    return { jobId, assignments };
  };
  return { companyId, managerId, workerId, otherId, job, ...(await job()) };
}

type World = Awaited<ReturnType<typeof world>>;

const shiftRows = (w: World, shiftId: string, workerId: string, jobId = w.jobId, assignments = w.assignments): [Row, Row] => [
  { company_id: w.companyId, shift_id: shiftId },
  {
    company_id: w.companyId, shift_id: shiftId, assignment_id: assignments[workerId], job_id: jobId,
    worker_id: workerId, status: "ended", started_at: START, ended_at: END, break_minutes: 30,
    offline_queued: false, recorded_by: workerId, end_received_at: END,
  },
];

async function shift(w: World, workerId = w.workerId, jobId = w.jobId, assignments = w.assignments): Promise<string> {
  const shiftId = randomUUID();
  const [key, row] = shiftRows(w, shiftId, workerId, jobId, assignments);
  await add("operational.shift_keys", key);
  await add("operational.shifts", row);
  return shiftId;
}

const header = (w: World, submissionId: string, shiftId: string | null, change: Row = {}): Row => ({
  company_id: w.companyId,
  submission_id: submissionId,
  submission_type: shiftId === null ? "expense" : "timesheet",
  job_id: w.jobId,
  submitter_id: w.workerId,
  shift_id: shiftId,
  requires_ceo: false,
  ...change,
});

const sheet = (w: World, submissionId: string, change: Row = {}): Row => ({
  company_id: w.companyId,
  submission_id: submissionId,
  worker_id: w.workerId,
  assignment_id: w.assignments[w.workerId],
  started_at: START,
  ended_at: END,
  break_minutes: 30,
  worked_seconds: 27000,
  pm_closed: false,
  recorded_by: w.workerId,
  start_received_at: START,
  end_received_at: END,
  starts_before_assignment: false,
  ends_after_removal: false,
  ends_after_completion: false,
  ...change,
});

// 7.5 hours at 12.50.
const price = (w: World, submissionId: string, change: Row = {}): Row => ({
  company_id: w.companyId,
  submission_id: submissionId,
  worked_seconds: 27000,
  rate: "12.50",
  rate_currency: "GBP",
  rate_source: "worker_profile",
  rate_set_by: w.managerId,
  billable_seconds: 27000,
  gross_value: "93.75",
  ...change,
});

/** The row a report or expense header is written with. */
const content = (w: World, submissionId: string, type: "report" | "expense"): Row =>
  type === "report"
    ? { company_id: w.companyId, submission_id: submissionId, work_summary: "Rewired" }
    : {
        company_id: w.companyId, submission_id: submissionId, amount: "12.50", category: "travel",
        date_incurred: "2026-03-02", description: "Bus",
      };

interface Changes {
  id?: string;
  shiftId?: string;
  header?: Row;
  sheet?: Row;
  price?: Row;
}

/** A timesheet submission with its facts and price, in one transaction, as the shift end writes it. */
async function submit(w: World, changes: Changes = {}) {
  const id = changes.id ?? randomUUID();
  const shiftId = changes.shiftId ?? (await shift(w));
  const result = await together(async (query) => {
    await insert(query, "review.submissions", header(w, id, shiftId, changes.header));
    await insert(query, "review.timesheet_submissions", sheet(w, id, changes.sheet));
    await insert(query, "review.timesheet_pricing", price(w, id, changes.price));
  });
  return { id, shiftId, result };
}

async function submitted(w: World, changes: Changes = {}) {
  const made = await submit(w, changes);
  expect(made.result).toBe("accepted");
  return made;
}

/**
 * A header without a timesheet's facts: an expense, or with a shift a timesheet. A pending report or
 * expense gets its own row in the same transaction; a decided one can have none.
 */
async function headerOnly(w: World, shiftId: string | null = null, change: Row = {}) {
  const id = (change.submission_id as string | undefined) ?? randomUUID();
  const row = header(w, id, shiftId, change);
  const type = row.submission_type;
  const result = await together(async (query) => {
    await insert(query, "review.submissions", row);
    if ((type === "report" || type === "expense") && (row.status ?? "pending_review") === "pending_review") {
      await insert(query, `review.${type}_submissions`, content(w, id, type));
    }
  });
  return { id, result };
}

const set = (table: string, id: string, change: Row): [string, unknown[]] => {
  const columns = Object.keys(change);
  return [
    `UPDATE ${table} SET ${columns.map((c, i) => `${c} = $${i + 2}`).join(", ")} WHERE submission_id = $1`,
    [id, ...Object.values(change)],
  ];
};
const update = (table: string, id: string, change: Row) => outcome(...set(`review.${table}`, id, change));

/** Opened and then approved, in two transactions, as the use cases do. */
async function approve(w: World, id: string): Promise<string> {
  const first = await update("submissions", id, opened(w));
  return first === "accepted" ? update("submissions", id, approved(w)) : first;
}

const opened = (w: World): Row => ({ opened_at: new Date(), opened_by: w.managerId });
const approved = (w: World): Row => ({ status: "approved", decided_at: new Date(), decided_by: w.managerId });
const rejected = (w: World): Row => ({ status: "rejected", decided_at: new Date(), decided_by: w.managerId });
const withdrawn = (): Row => ({ status: "withdrawn", withdrawn_at: new Date() });

const REASON = "The times are wrong";
const reasonRow = (w: World, id: string, reason: unknown = REASON): Row => ({
  company_id: w.companyId,
  submission_id: id,
  reason,
});

/** The rejection as the use case writes it: the reason and the status, in one transaction. */
const reject = (w: World, id: string, reason: unknown = REASON) =>
  together(async (query) => {
    await insert(query, "review.rejections", reasonRow(w, id, reason));
    await query(...set("review.submissions", id, rejected(w)));
  });

const TABLES = ["rejections", "submissions", "timesheet_pricing", "timesheet_submissions"];
const PART_4_2 = [
  "expense_submissions", "files", "issue_logs", "report_equipment_lines", "report_qa_observations",
  "report_stock_lines", "report_submissions", "submission_limit_notices",
];
// Corrections on top (§3.7a), pinned at the end of this file.
const PART_4_3 = ["item_corrections"];
const PART_4_1 = `(${TABLES.map((name) => `'review.${name}'::regclass`).join(",")})`;

describe("the catalogue of part 4.1", () => {
  it("has these tables and no other, beside those of the later parts", async () => {
    expect
      .soft(await lines(`SELECT tablename AS line FROM pg_tables WHERE schemaname = 'review' ORDER BY 1`))
      .toEqual([...TABLES, ...PART_4_2, ...PART_4_3].sort());
  });

  it("has the specified columns, types, nulls and defaults", async () => {
    const actual = await lines(
      `SELECT c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
              || CASE WHEN a.attnotnull THEN ' not null' ELSE '' END
              || COALESCE(' default ' || pg_get_expr(d.adbin, d.adrelid), '') AS line
         FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid IN ${PART_4_1} AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY c.relname COLLATE "C", a.attnum`,
    );
    const time = "timestamp with time zone";
    expect(actual).toEqual([
      "rejections.submission_id uuid not null",
      "rejections.company_id uuid not null",
      "rejections.reason text not null",
      `rejections.created_at ${time} not null default clock_timestamp()`,
      "submissions.submission_id uuid not null",
      "submissions.company_id uuid not null",
      "submissions.submission_type text not null",
      "submissions.job_id uuid not null",
      "submissions.submitter_id uuid not null",
      "submissions.shift_id uuid",
      "submissions.status text not null default 'pending_review'::text",
      "submissions.requires_ceo boolean not null",
      "submissions.rejected_submission_ref uuid",
      `submissions.captured_at ${time}`,
      "submissions.offline_queued boolean not null default false",
      "submissions.device_id text",
      `submissions.submitted_at ${time} not null default clock_timestamp()`,
      "submissions.created_xact xid8 not null default pg_current_xact_id()",
      `submissions.opened_at ${time}`,
      "submissions.opened_by uuid",
      `submissions.decided_at ${time}`,
      "submissions.decided_by uuid",
      "submissions.decided_xact xid8",
      `submissions.withdrawn_at ${time}`,
      "submissions.arrived_late boolean not null default false",
      "submissions.work_of uuid",
      "submissions.author_id uuid not null default COALESCE(work_of, submitter_id)",
      "submissions.is_direct boolean not null default false",
      "timesheet_pricing.submission_id uuid not null",
      "timesheet_pricing.company_id uuid not null",
      "timesheet_pricing.worked_seconds bigint not null",
      "timesheet_pricing.rate numeric(10,2) not null",
      "timesheet_pricing.rate_currency text not null",
      "timesheet_pricing.rate_source text not null",
      "timesheet_pricing.rate_set_by uuid not null",
      "timesheet_pricing.billable_seconds bigint not null",
      "timesheet_pricing.gross_value numeric(20,2) not null",
      "timesheet_pricing.billable_adjustment_reason text",
      "timesheet_submissions.submission_id uuid not null",
      "timesheet_submissions.company_id uuid not null",
      "timesheet_submissions.worker_id uuid not null",
      "timesheet_submissions.assignment_id uuid not null",
      `timesheet_submissions.started_at ${time} not null`,
      `timesheet_submissions.ended_at ${time} not null`,
      "timesheet_submissions.break_minutes integer not null",
      "timesheet_submissions.worked_seconds bigint not null",
      "timesheet_submissions.notes text",
      "timesheet_submissions.pm_closed boolean not null",
      "timesheet_submissions.pm_closed_by uuid",
      "timesheet_submissions.pm_close_reason text",
      "timesheet_submissions.recorded_by uuid not null",
      `timesheet_submissions.start_received_at ${time} not null`,
      `timesheet_submissions.end_received_at ${time}`,
      `timesheet_submissions.removed_at ${time}`,
      "timesheet_submissions.held_shift_id uuid",
      "timesheet_submissions.starts_before_assignment boolean not null",
      "timesheet_submissions.ends_after_removal boolean not null",
      "timesheet_submissions.ends_after_completion boolean not null",
    ]);
  });

  it("has the specified keys, each holding the company", async () => {
    const actual = await lines(
      `SELECT conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) AS line
         FROM pg_constraint WHERE conrelid IN ${PART_4_1} AND contype IN ('p','f','u') ORDER BY 1`,
    );
    const user = (table: string, column: string) =>
      `review.${table} ${table}_${column}_fkey FOREIGN KEY (company_id, ${column}) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT`;
    const company = (table: string) =>
      `review.${table} ${table}_company_id_fkey FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT`;
    const primary = (table: string) => `review.${table} ${table}_pkey PRIMARY KEY (company_id, submission_id)`;
    const own = "REFERENCES review.submissions(company_id, submission_id) ON DELETE RESTRICT";
    expect([...actual].sort()).toEqual(
      [
        ...TABLES.map(company),
        ...TABLES.map(primary),
        user("submissions", "submitter_id"),
        user("submissions", "opened_by"),
        user("submissions", "decided_by"),
        user("submissions", "work_of"),
        user("timesheet_submissions", "worker_id"),
        user("timesheet_submissions", "pm_closed_by"),
        user("timesheet_submissions", "recorded_by"),
        user("timesheet_pricing", "rate_set_by"),
        "review.submissions submissions_job_id_fkey FOREIGN KEY (company_id, job_id) REFERENCES operational.jobs(company_id, job_id) ON DELETE RESTRICT",
        "review.submissions submissions_shift_id_fkey FOREIGN KEY (company_id, shift_id, job_id, author_id) REFERENCES operational.shifts(company_id, shift_id, job_id, worker_id) ON DELETE RESTRICT",
        `review.submissions submissions_rejected_ref_fkey FOREIGN KEY (company_id, rejected_submission_ref) ${own}`,
        `review.rejections rejections_submission_id_fkey FOREIGN KEY (company_id, submission_id) ${own}`,
        `review.timesheet_submissions timesheet_submissions_submission_id_fkey FOREIGN KEY (company_id, submission_id) ${own}`,
        "review.timesheet_submissions timesheet_submissions_worked_key UNIQUE (company_id, submission_id, worked_seconds)",
        "review.timesheet_submissions timesheet_submissions_held_shift_key UNIQUE (company_id, held_shift_id)",
        "review.timesheet_pricing timesheet_pricing_submission_id_fkey FOREIGN KEY (company_id, submission_id, worked_seconds) REFERENCES review.timesheet_submissions(company_id, submission_id, worked_seconds) ON DELETE RESTRICT",
      ].sort(),
    );
  });

  it("has the indexes of the two submission tables, partial ones with their predicate", async () => {
    const actual = await lines(
      `SELECT c.relname || CASE WHEN i.indisunique THEN ' unique ' ELSE ' ' END
              || regexp_replace(pg_get_indexdef(i.indexrelid), '^.* USING btree ', '') AS line
         FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
        WHERE i.indrelid IN ('review.submissions'::regclass, 'review.timesheet_submissions'::regclass)
        ORDER BY c.relname COLLATE "C"`,
    );
    const pending = "WHERE (status = 'pending_review'::text)";
    expect(actual).toEqual([
      "submissions_company_id_decided_at_idx (company_id, decided_at) WHERE (decided_at IS NOT NULL)",
      "submissions_company_id_job_id_author_id_idx (company_id, job_id, author_id) WHERE (submission_type = 'expense'::text)",
      "submissions_company_id_job_id_late_pending_idx (company_id, job_id) WHERE ((status = 'pending_review'::text) AND arrived_late)",
      "submissions_company_id_job_id_submitted_at_idx (company_id, job_id, submitted_at, submission_id)",
      `submissions_company_id_job_id_submitted_at_pending_idx (company_id, job_id, submitted_at, submission_id) ${pending}`,
      "submissions_company_id_rejected_submission_ref_idx (company_id, rejected_submission_ref)",
      "submissions_company_id_shift_id_type_idx (company_id, shift_id, submission_type, submitted_at, submission_id)",
      "submissions_company_id_submitted_at_idx (company_id, submitted_at, submission_id)",
      `submissions_company_id_submitted_at_pending_idx (company_id, submitted_at, submission_id) ${pending}`,
      "submissions_company_id_submitter_id_submitted_at_idx (company_id, submitter_id, submitted_at, submission_id)",
      "submissions_company_id_work_of_submitted_at_idx (company_id, work_of, submitted_at, submission_id) WHERE (work_of IS NOT NULL)",
      "submissions_correction_key unique (company_id, rejected_submission_ref) WHERE (status <> 'withdrawn'::text)",
      "submissions_live_shift_key unique (company_id, submission_type, shift_id) WHERE ((shift_id IS NOT NULL) AND (status = ANY (ARRAY['pending_review'::text, 'approved'::text])))",
      "submissions_pkey unique (company_id, submission_id)",
      "timesheet_submissions_company_id_worker_id_ended_at_idx (company_id, worker_id, ended_at, started_at, submission_id)",
      "timesheet_submissions_held_shift_key unique (company_id, held_shift_id)",
      "timesheet_submissions_pkey unique (company_id, submission_id)",
      "timesheet_submissions_worked_key unique (company_id, submission_id, worked_seconds)",
    ]);
  });

  it("has the specified checks and triggers, and no function anyone may call", async () => {
    expect(
      await lines(`SELECT conname AS line FROM pg_constraint WHERE conrelid IN ${PART_4_1} AND contype = 'c' ORDER BY conname COLLATE "C"`),
    ).toEqual(
      [
        "rejections_reason",
        ...[
          "arrived_late", "decided", "device_id", "direct", "opened", "self_decision", "self_open", "self_ref", "shift", "status",
          "type", "withdrawn", "work_of",
        ].map(
          (name) => `submissions_${name}`,
        ),
        ...["billable", "currency", "gross", "rate", "reason", "source"].map((name) => `timesheet_pricing_${name}`),
        ...["break", "interval", "notes", "pm_closed", "worked"].map((name) => `timesheet_submissions_${name}`),
      ].map((name) => `${name}_check`),
    );
    expect(
      await lines(
        `SELECT tgname AS line FROM pg_trigger WHERE tgrelid IN ${PART_4_1} AND NOT tgisinternal ORDER BY tgname COLLATE "C"`,
      ),
    ).toEqual([
      "rejections_no_delete",
      "rejections_no_truncate",
      "rejections_no_update",
      "rejections_pair",
      "submissions_content_pair",
      "submissions_enforce_rules",
      "submissions_insert_rule",
      "submissions_no_delete",
      "submissions_no_truncate",
      "submissions_rejection_pair",
      "timesheet_pricing_approval_pair",
      "timesheet_pricing_enforce_rules",
      "timesheet_pricing_insert_rule",
      "timesheet_pricing_no_delete",
      "timesheet_pricing_no_truncate",
      "timesheet_submissions_insert_rule",
      "timesheet_submissions_no_delete",
      "timesheet_submissions_no_truncate",
      "timesheet_submissions_no_update",
    ]);
    expect(
      await lines(
        `SELECT proname || ' ' || array_to_string(proconfig, ',') || CASE WHEN prosecdef THEN ' definer' ELSE '' END
                || CASE WHEN has_function_privilege('ledger_app', oid, 'EXECUTE') THEN ' executable' ELSE '' END AS line
           FROM pg_proc WHERE pronamespace = 'review'::regnamespace ORDER BY proname COLLATE "C"`,
      ),
    ).toEqual(
      [
        "enforce_content_insert",
        "enforce_content_written",
        "enforce_correction_lineage",
        "enforce_expense_rules",
        "enforce_file_insert",
        "enforce_file_rules",
        "enforce_issue_rules",
        "enforce_item_correction",
        "enforce_override_is_approved",
        "enforce_pricing_insert",
        "enforce_pricing_is_approved",
        "enforce_pricing_rules",
        "enforce_reason_is_rejected",
        "enforce_rejected_has_reason",
        "enforce_submission_rules",
        "enforce_timesheet_insert",
        "refuse_delete",
        "refuse_update",
      ].map((name) => `${name} search_path=pg_catalog`),
    );
  });
});

const violates = (constraint: string) => `23514 ${constraint}`;
const refused = (message: string) => `42501 ${message}`;
const unrelated = refused("a correction names a rejected submission of the same work");
const unpriced = refused("a timesheet needs its hours and price");
const unapproved = refused("a price is lowered only inside its approval");

describe("the checks of the header", () => {
  it.each<[string, Row, string]>([
    ["an unknown status", { status: "open" }, "submissions_status_check"],
    ["a time of opening alone", { opened_at: START }, "submissions_opened_check"],
    ["approved with no decision", { status: "approved" }, "submissions_decided_check"],
    ["withdrawn with no time", { status: "withdrawn" }, "submissions_withdrawn_check"],
    ["a time of withdrawal while pending", { withdrawn_at: START }, "submissions_withdrawn_check"],
    ["an empty device id", { device_id: "" }, "submissions_device_id_check"],
    ["a padded device id", { device_id: " a" }, "submissions_device_id_check"],
    ["a device id of 101", { device_id: "d".repeat(101) }, "submissions_device_id_check"],
    ["a line feed in a device id", { device_id: "a\nb" }, "submissions_device_id_check"],
  ])("refuses %s", async (_name, change, constraint) => {
    const w = await world();
    expect.soft((await headerOnly(w, null, change)).result).toBe(violates(constraint));
  });

  it("holds the people, the decision and the reference to each other", async () => {
    const w = await world();
    const id = randomUUID();
    const decided = { status: "approved", decided_at: START, decided_by: w.managerId, decided_xact: "1" };
    const cases: [Row, string][] = [
      [{ opened_by: w.managerId }, "submissions_opened_check"],
      [{ opened_at: START, opened_by: w.workerId }, "submissions_self_open_check"],
      [{ ...decided, decided_by: w.workerId }, "submissions_self_decision_check"],
      [{ ...decided, decided_by: null }, "submissions_decided_check"],
      [{ ...decided, decided_at: null }, "submissions_decided_check"],
      [{ ...decided, decided_xact: null }, "submissions_decided_check"],
      [{ ...decided, status: "pending_review" }, "submissions_decided_check"],
      [{ decided_xact: "1" }, "submissions_decided_check"],
    ];
    for (const [change, constraint] of cases) {
      expect.soft((await headerOnly(w, null, change)).result, constraint).toBe(violates(constraint));
    }
    // Every check passes; only the content is missing, which no decided row can be given.
    expect.soft((await headerOnly(w, null, decided)).result).toBe(refused("an expense needs its content"));
    expect.soft((await headerOnly(w, null, { device_id: "d".repeat(100) })).result).toBe("accepted");
    // A row cannot be its own predecessor: the lineage rule speaks first, the check stands under it.
    const itself = { submission_id: id, rejected_submission_ref: id };
    expect.soft((await headerOnly(w, null, itself)).result).toBe(unrelated);
  });

  it("gives a shift exactly to a timesheet and a report", async () => {
    const w = await world();
    const shiftId = await shift(w);
    // With a shift, so that only the type is at fault.
    expect.soft((await headerOnly(w, shiftId, { submission_type: "issue" })).result).toBe(violates("submissions_type_check"));
    expect.soft((await headerOnly(w, shiftId, { submission_type: "expense" })).result).toBe(violates("submissions_shift_check"));
    for (const submission_type of ["timesheet", "report"]) {
      expect.soft((await headerOnly(w, null, { submission_type })).result).toBe(violates("submissions_shift_check"));
    }
    expect.soft((await headerOnly(w, shiftId, { submission_type: "report" })).result).toBe("accepted");
    expect.soft((await submit(w, { shiftId })).result).toBe("accepted");
    expect.soft((await headerOnly(w, null)).result).toBe("accepted");
  });
});

describe("the checks of a timesheet and its price", () => {
  it.each<[string, Row, string]>([
    ["no time between start and end", { ended_at: START }, "interval"],
    ["a negative break", { break_minutes: -1 }, "break"],
    ["no worked time", { worked_seconds: 0 }, "worked"],
    ["an empty note", { notes: "" }, "notes"],
    ["a padded note", { notes: "a " }, "notes"],
    ["a note of 2,001", { notes: "n".repeat(2001) }, "notes"],
    ["a tab in a note", { notes: "a\tb" }, "notes"],
    ["closed by a manager, with nobody", { pm_closed: true, pm_close_reason: "Forgot" }, "pm_closed"],
    ["closed by a manager, with no reason", { pm_closed: true, pm_closed_by: "manager" }, "pm_closed"],
    ["a closer on a shift not closed", { pm_closed_by: "manager" }, "pm_closed"],
    ["a reason on a shift not closed", { pm_close_reason: "Forgot" }, "pm_closed"],
  ])("refuses %s", async (_name, change, check) => {
    const w = await world();
    const named = change.pm_closed_by === "manager" ? { ...change, pm_closed_by: w.managerId } : change;
    expect.soft((await submit(w, { sheet: named })).result).toBe(violates(`timesheet_submissions_${check}_check`));
  });

  it("is no stricter than the shift: seconds, a long break, a note of 2,000 characters in lines and a manager's close", async () => {
    const w = await world();
    await submitted(w, {
      sheet: { ended_at: new Date(START.getTime() + 30_000), worked_seconds: 30, break_minutes: 100_000 },
      price: { worked_seconds: 30, billable_seconds: 30, gross_value: "0.10" },
    });
    await submitted(w, {
      sheet: { notes: `a\n${"b".repeat(1998)}`, pm_closed: true, pm_closed_by: w.managerId, pm_close_reason: "Forgot" },
    });
  });

  it.each<[string, Row, string]>([
    ["no rate", { rate: "0", gross_value: "0.00" }, "rate"],
    ["a rate that is no number", { rate: "NaN", gross_value: "NaN" }, "rate"],
    ["another currency", { rate_currency: "EUR" }, "currency"],
    ["an unknown source", { rate_source: "manual" }, "source"],
    ["no billable time", { billable_seconds: 0, billable_adjustment_reason: "Less" }, "billable"],
    ["more billable than worked", { billable_seconds: 27001 }, "billable"],
    ["a value a penny out", { gross_value: "93.76" }, "gross"],
    ["a value of the billable time, not of the hours worked", { billable_seconds: 3600, gross_value: "12.50", billable_adjustment_reason: "Less" }, "gross"],
    ["a reason with nothing lowered", { billable_adjustment_reason: "Less" }, "reason"],
    ["lowered with no reason", { billable_seconds: 3600 }, "reason"],
    ["lowered with an empty reason", { billable_seconds: 3600, billable_adjustment_reason: "" }, "reason"],
    ["a reason of 1,001", { billable_seconds: 3600, billable_adjustment_reason: "r".repeat(1001) }, "reason"],
    ["a tab in a reason", { billable_seconds: 3600, billable_adjustment_reason: "a\tb" }, "reason"],
  ])("refuses %s", async (_name, change, check) => {
    const w = await world();
    expect.soft((await submit(w, { price: change })).result).toBe(violates(`timesheet_pricing_${check}_check`));
  });

  it("takes a lowered price with its reason, of 1,000 characters in lines", async () => {
    const w = await world();
    await submitted(w, {
      price: { billable_seconds: 3600, billable_adjustment_reason: `a\n${"r".repeat(998)}` },
    });
  });
});

describe("the checks of a rejection", () => {
  it.each<[string, unknown, string]>([
    ["9 characters", "123456789", violates("rejections_reason_check")],
    ["1,001 characters", "r".repeat(1001), violates("rejections_reason_check")],
    ["a padded reason", " a reason long enough", violates("rejections_reason_check")],
    ["a tab", "a reason\twith a tab", violates("rejections_reason_check")],
    ["no reason", null, "23502"],
  ])("refuses %s", async (_name, reason, expected) => {
    const w = await world();
    const { id } = await submitted(w);
    expect.soft(await reject(w, id, reason)).toContain(expected);
  });

  it("takes 10 and 1,000 characters, in lines", async () => {
    const w = await world();
    for (const reason of ["ten chars!", `a\n${"r".repeat(998)}`]) {
      expect.soft(await reject(w, (await submitted(w)).id, reason)).toBe("accepted");
    }
  });
});

describe("the keys, across two companies", () => {
  it("refuses a job, a shift and a person of another company", async () => {
    const [w, other] = [await world(), await world()];
    const theirs = await shift(other);
    const fk = (name: string) => `23503 ${name}_fkey`;
    expect.soft((await headerOnly(w, null, { job_id: other.jobId })).result).toBe(fk("submissions_job_id"));
    expect.soft((await headerOnly(w, null, { submitter_id: other.workerId })).result).toBe(fk("submissions_submitter_id"));
    expect.soft((await headerOnly(w, null, { opened_at: START, opened_by: other.managerId })).result).toBe(
      fk("submissions_opened_by"),
    );
    const decided = { status: "approved", decided_at: START, decided_by: other.managerId, decided_xact: "1" };
    expect.soft((await headerOnly(w, null, decided)).result).toBe(fk("submissions_decided_by"));
    expect.soft((await headerOnly(w, theirs)).result).toBe(fk("submissions_shift_id"));
    expect.soft((await submit(w, { sheet: { recorded_by: other.managerId } })).result).toBe(fk("timesheet_submissions_recorded_by"));
    const closed = { pm_closed: true, pm_closed_by: other.managerId, pm_close_reason: "Forgot" };
    expect.soft((await submit(w, { sheet: closed })).result).toBe(fk("timesheet_submissions_pm_closed_by"));
    expect.soft((await submit(w, { price: { rate_set_by: other.managerId } })).result).toBe(fk("timesheet_pricing_rate_set_by"));
  });

  it("holds a shift to the sender and the job it was worked on", async () => {
    const w = await world();
    const elsewhere = await w.job();
    const shiftId = await shift(w);
    expect.soft((await headerOnly(w, shiftId, { submitter_id: w.otherId })).result).toBe("23503 submissions_shift_id_fkey");
    expect.soft((await headerOnly(w, shiftId, { job_id: elsewhere.jobId })).result).toBe("23503 submissions_shift_id_fkey");
  });

  it("holds a reference, a rejection and a price to the company's own submission", async () => {
    const [w, other] = [await world(), await world()];
    const theirs = (await submitted(other)).id;
    expect.soft((await headerOnly(w, null, { rejected_submission_ref: theirs })).result).toBe(unrelated);
    expect.soft(await outcome(insertText("review.rejections", reasonRow(w, theirs)), Object.values(reasonRow(w, theirs)))).toBe(
      "23503 rejections_submission_id_fkey",
    );
    // A price with no timesheet, and one whose copy of the worked time is not the timesheet's.
    const id = randomUUID();
    const shiftId = await shift(w);
    for (const rows of [[price(w, id)], [sheet(w, id), price(w, id, { worked_seconds: 27001, billable_seconds: 27001 })]]) {
      const result = await together(async (query) => {
        await insert(query, "review.submissions", header(w, id, shiftId));
        if (rows.length === 2) await insert(query, "review.timesheet_submissions", rows[0]!);
        await insert(query, "review.timesheet_pricing", rows.at(-1)!);
      });
      expect(result).toBe("23503 timesheet_pricing_submission_id_fkey");
    }
  });

  it("gives each company its own ids", async () => {
    const [w, other] = [await world(), await world()];
    const { id, shiftId } = await submitted(w);
    const theirShift = shiftId;
    const [key, row] = shiftRows(other, theirShift, other.workerId);
    await add("operational.shift_keys", key);
    await add("operational.shifts", row);
    await submitted(other, { id, shiftId: theirShift });
    expect.soft((await headerOnly(w, null, { submission_id: id })).result).toBe("23505 submissions_pkey");
  });

  it("allows one live timesheet and one live report for a shift", async () => {
    const w = await world();
    const first = await submitted(w);
    const again = () => submit(w, { shiftId: first.shiftId });
    expect.soft((await again()).result).toBe("23505 submissions_live_shift_key");
    expect.soft((await headerOnly(w, first.shiftId, { submission_type: "report" })).result).toBe("accepted");
    expect.soft(await approve(w, first.id)).toBe("accepted");
    expect.soft((await again()).result).toBe("23505 submissions_live_shift_key");

    for (const end of ["rejected", "withdrawn"]) {
      const gone = await submitted(w);
      expect(end === "rejected" ? await reject(w, gone.id) : await update("submissions", gone.id, withdrawn())).toBe("accepted");
      await submitted(w, { shiftId: gone.shiftId });
    }
  });

  it("allows one correction that counts for a rejection", async () => {
    const w = await world();
    const first = await headerOnly(w);
    expect.soft(await reject(w, first.id)).toBe("accepted");
    const correction = () => headerOnly(w, null, { rejected_submission_ref: first.id });
    const one = await correction();
    expect(one.result).toBe("accepted");
    expect.soft((await correction()).result).toBe("23505 submissions_correction_key");
    expect.soft(await update("submissions", one.id, withdrawn())).toBe("accepted");
    expect.soft((await correction()).result).toBe("accepted");
  });

  it("accepts held hours once, whatever became of the first", async () => {
    const w = await world();
    const shiftId = await shift(w);
    const late = { shiftId, sheet: { held_shift_id: shiftId } };
    const first = await submitted(w, late);
    expect.soft(await reject(w, first.id)).toBe("accepted");
    expect.soft((await submit(w, late)).result).toBe("23505 timesheet_submissions_held_shift_key");
  });
});

describe("the header's rules", () => {
  it("lets nothing change once decided or withdrawn, for the owner too", async () => {
    const w = await world();
    const done = refused("a decided or withdrawn submission cannot change");
    for (const end of ["approved", "rejected", "withdrawn"]) {
      const { id } = await submitted(w);
      if (end === "approved") expect.soft(await approve(w, id)).toBe("accepted");
      if (end === "rejected") expect.soft(await reject(w, id)).toBe("accepted");
      if (end === "withdrawn") expect.soft(await update("submissions", id, withdrawn())).toBe("accepted");
      // An approved row is already opened: opening it again is a change like any other.
      for (const change of [{ status: "pending_review" }, { opened_at: START, opened_by: w.otherId }, { device_id: "x" }, { status: end }]) {
        expect.soft(await update("submissions", id, change), end).toBe(done);
      }
    }
  });

  it("lets no content column change while pending", async () => {
    const w = await world();
    const { id } = await submitted(w);
    const elsewhere = await w.job();
    const changes: Row = {
      submission_id: randomUUID(),
      company_id: randomUUID(),
      submission_type: "report",
      job_id: elsewhere.jobId,
      submitter_id: w.otherId,
      shift_id: await shift(w),
      requires_ceo: true,
      rejected_submission_ref: randomUUID(),
      captured_at: START,
      offline_queued: true,
      device_id: "phone",
      arrived_late: true,
      work_of: w.otherId,
      submitted_at: START,
      created_xact: "1",
    };
    for (const [column, value] of Object.entries(changes)) {
      expect.soft(await update("submissions", id, { [column]: value }), column).toBe(
        refused("the content of a submission cannot change"),
      );
    }
  });

  it("is opened once, and then cannot be withdrawn", async () => {
    const w = await world();
    const { id } = await submitted(w);
    expect.soft(await update("submissions", id, opened(w))).toBe("accepted");
    for (const change of [{ opened_at: START }, { opened_by: w.otherId }, { opened_at: null, opened_by: null }]) {
      expect.soft(await update("submissions", id, change)).toBe(refused("a submission is opened once"));
    }
    expect.soft(await update("submissions", id, withdrawn())).toBe(refused("an opened submission cannot be withdrawn"));
    expect.soft(await update("submissions", id, approved(w))).toBe("accepted");
  });

  it("names the deciding transaction itself", async () => {
    const w = await world();
    const pending = (await submitted(w)).id;
    expect.soft(await update("submissions", pending, { decided_xact: "1" })).toBe(refused("only a decision names its transaction"));
    for (const decide of [approved, rejected]) {
      const { id } = await submitted(w);
      if (decide === approved) await update("submissions", id, opened(w));
      let ids: unknown;
      const result = await together(async (query) => {
        if (decide === rejected) await insert(query, "review.rejections", reasonRow(w, id));
        await query(...set("review.submissions", id, { ...decide(w), decided_xact: "1" }));
        ids = (
          await query(
            "SELECT decided_xact = pg_current_xact_id() AS now, created_xact = decided_xact AS made_now FROM review.submissions WHERE submission_id = $1",
            [id],
          )
        ).rows[0];
      });
      expect(result).toBe("accepted");
      expect(ids).toEqual({ now: true, made_now: false });
    }
  });
});

describe("the price's one change", () => {
  const lowered = (seconds: number): Row => ({ billable_seconds: seconds, billable_adjustment_reason: "Left early" });
  const once = refused("billable time is only lowered, and once");

  it("lowers billable time once, while pending", async () => {
    const w = await world();
    const { id } = await submitted(w);
    expect.soft(await update("timesheet_pricing", id, { billable_adjustment_reason: "x" })).toBe(once);
    expect.soft(await update("timesheet_pricing", id, { billable_seconds: 27000 })).toBe(once);
    expect.soft(await update("timesheet_pricing", id, lowered(30000))).toBe(once);
    expect.soft(await update("timesheet_pricing", id, { billable_seconds: null })).toBe(once);
    // Once, inside the approval; a second time in the same transaction is refused too.
    await update("submissions", id, opened(w));
    for (const second of [lowered(1800), lowered(27000)]) {
      expect.soft(
        await together(async (query) => {
          await query(...set("review.timesheet_pricing", id, lowered(3600)));
          await query(...set("review.timesheet_pricing", id, second));
        }),
      ).toBe(once);
    }
    expect.soft(await lowerAndApprove(w, id)).toBe("accepted");
  });

  const lowerAndApprove = (w: World, id: string) =>
    together(async (query) => {
      await query(...set("review.timesheet_pricing", id, lowered(3600)));
      await query(...set("review.submissions", id, approved(w)));
    });

  it("never changes the gross value, which is of the hours worked (D-47)", async () => {
    const w = await world();
    const { id } = await submitted(w);
    await update("submissions", id, opened(w));
    expect.soft(
      await together(async (query) => {
        await query(...set("review.timesheet_pricing", id, { ...lowered(3600), gross_value: "12.50" }));
        await query(...set("review.submissions", id, approved(w)));
      }),
    ).toBe(refused("the frozen price cannot change"));
    expect(
      await attempt(() => asApp(w, (uow) => appSet(uow, "timesheet_pricing", id, { gross_value: "93.75" }))),
    ).toBe("42501 permission denied for table timesheet_pricing");
  });

  const priceOf = async (id: string) =>
    (await rows<{ billable_seconds: string }>("SELECT billable_seconds FROM review.timesheet_pricing WHERE submission_id = $1", [id]))[0]!
      .billable_seconds;

  it("is lowered only inside its approval", async () => {
    const w = await world();
    const { id } = await submitted(w);
    expect.soft(await update("timesheet_pricing", id, lowered(3600))).toBe(unapproved);
    await update("submissions", id, opened(w));
    expect.soft(await update("timesheet_pricing", id, lowered(3600))).toBe(unapproved);
    // Rejected in the same transaction is not an approval.
    expect.soft(
      await together(async (query) => {
        await query(...set("review.timesheet_pricing", id, lowered(3600)));
        await insert(query, "review.rejections", reasonRow(w, id));
        await query(...set("review.submissions", id, rejected(w)));
      }),
    ).toBe(unapproved);
    expect.soft(await priceOf(id)).toBe("27000");
    expect.soft(await lowerAndApprove(w, id)).toBe("accepted");
    expect.soft(await priceOf(id)).toBe("3600");
  });

  it("is not lowered by one session beside another's approval", async () => {
    const w = await world();
    const { id } = await submitted(w);
    await update("submissions", id, opened(w));
    let approval: string | undefined;
    // The second session reads `pending_review`, for the approval has not committed, and lowers;
    // the approval then commits first.
    const lowering = await together(async (late) => {
      approval = await together(async (first) => {
        await first(...set("review.submissions", id, approved(w)));
        await late(...set("review.timesheet_pricing", id, lowered(3600)));
      });
    });
    expect([approval, lowering]).toEqual(["accepted", unapproved]);
    expect(await priceOf(id)).toBe("27000");
  });

  it("changes nothing else", async () => {
    const w = await world();
    const { id } = await submitted(w);
    const frozen: Row = {
      submission_id: randomUUID(),
      company_id: randomUUID(),
      worked_seconds: 27001,
      rate: "99.00",
      rate_currency: "EUR",
      rate_source: "job_assignment_override",
      rate_set_by: w.otherId,
    };
    for (const [column, value] of Object.entries(frozen)) {
      expect.soft(await update("timesheet_pricing", id, { ...lowered(3600), [column]: value }), column).toBe(
        refused("the frozen price cannot change"),
      );
    }
  });

  it("is closed with the submission", async () => {
    const w = await world();
    for (const end of ["approved", "rejected", "withdrawn"]) {
      const { id } = await submitted(w);
      if (end === "approved") await approve(w, id);
      if (end === "rejected") await reject(w, id);
      if (end === "withdrawn") await update("submissions", id, withdrawn());
      expect.soft(await update("timesheet_pricing", id, lowered(3600)), end).toBe(
        refused("the price of a decided or withdrawn submission cannot change"),
      );
    }
  });
});

describe("content is written with its new header", () => {
  const hours = refused("these hours do not belong to a new timesheet submission");
  const priced = refused("a price is written only with its new submission");

  it("refuses hours with no header, a header of another kind or person, and another held shift", async () => {
    const w = await world();
    const shiftId = await shift(w);
    const alone = sheet(w, randomUUID());
    expect.soft(await outcome(insertText("review.timesheet_submissions", alone), Object.values(alone))).toBe(hours);
    const cases: Changes[] = [
      { header: { submission_type: "report" } },
      { header: { status: "approved", decided_at: START, decided_by: w.managerId, decided_xact: "1" } },
      { header: { created_xact: "1" } },
      { sheet: { worker_id: w.otherId } },
      { sheet: { held_shift_id: randomUUID() } },
    ];
    for (const changes of cases) expect.soft((await submit(w, { shiftId, ...changes })).result).toBe(hours);
  });

  it("refuses hours and a price added in a later transaction", async () => {
    const w = await world();
    const { id } = await submitted(w);
    const facts = sheet(w, id);
    expect.soft(await outcome(insertText("review.timesheet_submissions", facts), Object.values(facts))).toBe(hours);
    const money = price(w, id);
    expect.soft(await outcome(insertText("review.timesheet_pricing", money), Object.values(money))).toBe(priced);
  });

  it("refuses at commit a timesheet header without its hours and price", async () => {
    const w = await world();
    const shiftId = await shift(w);
    expect.soft((await headerOnly(w, shiftId)).result).toBe(unpriced);
    const id = randomUUID();
    let reached = false;
    expect.soft(
      await together(async (query) => {
        await insert(query, "review.submissions", header(w, id, shiftId));
        await insert(query, "review.timesheet_submissions", sheet(w, id));
        reached = true;
      }),
    ).toBe(unpriced);
    expect.soft(reached).toBe(true);
    expect.soft(await statusOf(id)).toEqual([]);
    // A report and an expense come with their own rows.
    expect.soft((await headerOnly(w, shiftId, { submission_type: "report" })).result).toBe("accepted");
    expect.soft((await headerOnly(w)).result).toBe("accepted");
  });

  it("refuses a price once the header is decided, in the same transaction", async () => {
    const w = await world();
    const id = randomUUID();
    const shiftId = await shift(w);
    expect(
      await together(async (query) => {
        await insert(query, "review.submissions", header(w, id, shiftId));
        await insert(query, "review.timesheet_submissions", sheet(w, id));
        await query(...set("review.submissions", id, opened(w)));
        await query(...set("review.submissions", id, approved(w)));
        await insert(query, "review.timesheet_pricing", price(w, id));
      }),
    ).toBe(priced);
  });
});

describe("approval follows an opening", () => {
  const unopened = refused("an unopened submission cannot be approved");

  it("refuses an unopened row, opened in the same update too, unless it holds late hours", async () => {
    const w = await world();
    const { id } = await submitted(w);
    expect.soft(await update("submissions", id, approved(w))).toBe(unopened);
    expect.soft(await update("submissions", id, { ...opened(w), ...approved(w) })).toBe(unopened);
    expect.soft((await headerOnly(w).then((made) => update("submissions", made.id, approved(w))))).toBe(unopened);
    expect.soft(await approve(w, id)).toBe("accepted");

    const shiftId = await shift(w);
    const late = await submitted(w, { shiftId, sheet: { held_shift_id: shiftId } });
    expect.soft(await update("submissions", late.id, approved(w))).toBe("accepted");
    // A late row in the table lets no other row through.
    expect.soft(await update("submissions", (await submitted(w)).id, approved(w))).toBe(unopened);
  });

  it("asks no opening of a rejection", async () => {
    const w = await world();
    expect.soft(await reject(w, (await submitted(w)).id)).toBe("accepted");
  });

  it("refuses an opening and a withdrawal in one update", async () => {
    const w = await world();
    const { id } = await submitted(w);
    expect.soft(await update("submissions", id, { ...opened(w), ...withdrawn() })).toBe(
      refused("an opened submission cannot be withdrawn"),
    );
    expect.soft(await update("submissions", id, withdrawn())).toBe("accepted");
  });
});

describe("a correction names a rejected row of the same work", () => {
  const ref = (id: string): Row => ({ rejected_submission_ref: id });

  it("refuses a predecessor that is pending, approved or withdrawn, and takes a rejected one", async () => {
    const w = await world();
    for (const end of ["pending_review", "approved", "withdrawn", "rejected"]) {
      const { id } = await headerOnly(w);
      if (end === "approved") await approve(w, id);
      if (end === "withdrawn") await update("submissions", id, withdrawn());
      if (end === "rejected") await reject(w, id);
      expect.soft((await headerOnly(w, null, ref(id))).result, end).toBe(end === "rejected" ? "accepted" : unrelated);
    }
  });

  it("refuses another type, sender or shift, and takes an expense on another job", async () => {
    const w = await world();
    const elsewhere = await w.job();
    const first = await submitted(w);
    expect.soft(await reject(w, first.id)).toBe("accepted");
    const again = { ...ref(first.id) };
    expect.soft((await headerOnly(w, first.shiftId, { ...again, submission_type: "report" })).result).toBe(unrelated);
    expect.soft((await headerOnly(w, null, again)).result).toBe(unrelated);
    expect.soft((await submit(w, { header: again })).result).toBe(unrelated);
    expect.soft((await headerOnly(w, first.shiftId, { ...again, submitter_id: w.otherId })).result).toBe(unrelated);
    // The job of a timesheet or a report is fixed by its shift.
    expect.soft((await headerOnly(w, first.shiftId, { ...again, job_id: elsewhere.jobId })).result).toBe(
      "23503 submissions_shift_id_fkey",
    );
    expect.soft((await submit(w, { shiftId: first.shiftId, header: again })).result).toBe("accepted");

    const expense = await headerOnly(w);
    await reject(w, expense.id);
    expect.soft((await headerOnly(w, null, { ...ref(expense.id), submitter_id: w.otherId })).result).toBe(unrelated);
    expect.soft((await headerOnly(w, null, { ...ref(expense.id), job_id: elsewhere.jobId })).result).toBe("accepted");
  });
});

describe("a rejection and its reason go together", () => {
  const needs = refused("a rejected submission needs its reason");

  it("refuses either alone at commit, and takes them in either order", async () => {
    const w = await world();
    const { id } = await submitted(w);
    expect.soft(await update("submissions", id, rejected(w))).toBe(needs);
    const row = reasonRow(w, id);
    expect.soft(await outcome(insertText("review.rejections", row), Object.values(row))).toBe(
      refused("only a rejected submission has a reason"),
    );
    expect(
      await together(async (query) => {
        await query(...set("review.submissions", id, rejected(w)));
        await insert(query, "review.rejections", row);
      }),
    ).toBe("accepted");
  });

  it("gets no header born rejected: a decided row can be given no content", async () => {
    const w = await world();
    const born = { status: "rejected", decided_at: START, decided_by: w.managerId, decided_xact: "1" };
    expect.soft((await headerOnly(w, null, born)).result).toBe(refused("an expense needs its content"));
  });
});

describe("rows that stay as written", () => {
  it("changes no timesheet and no rejection", async () => {
    const w = await world();
    const { id } = await submitted(w);
    expect.soft(await update("timesheet_submissions", id, { notes: "x" })).toBe(
      refused("rows of review.timesheet_submissions never change"),
    );
    expect.soft(await reject(w, id)).toBe("accepted");
    expect.soft(await update("rejections", id, { reason: "Another reason" })).toBe(refused("rows of review.rejections never change"));
  });

  it.each(TABLES)("deletes and truncates nothing from %s, for the owner too", async (table) => {
    const w = await world();
    const { id } = await submitted(w);
    expect.soft(await reject(w, id)).toBe("accepted");
    const never = refused(`rows of review.${table} are never deleted`);
    expect.soft(await outcome(`DELETE FROM review.${table} WHERE submission_id = $1`, [id])).toBe(never);
    expect.soft(await outcome(`TRUNCATE review.${table} CASCADE`)).toBe(never);
  });
});

// The same statements as the use cases will run them: as ledger_app, naming only the granted columns.
const appInsert = (uow: UnitOfWork, schema: string, table: string, row: Row) =>
  uow.tx.execute(
    sql`INSERT INTO ${sql.identifier(schema)}.${sql.identifier(table)}
      (${sql.join(Object.keys(row).map((column) => sql.identifier(column)), sql`, `)})
      VALUES (${sql.join(Object.values(row).map((value) => sql`${value}`), sql`, `)})`,
  );
const appSet = (uow: UnitOfWork, table: string, id: string, row: Row) =>
  uow.tx.execute(
    sql`UPDATE review.${sql.identifier(table)} SET ${sql.join(
      Object.entries(row).map(([column, value]) => sql`${sql.identifier(column)} = ${value}`),
      sql`, `,
    )} WHERE submission_id = ${id}`,
  );

const asApp = <T>(w: World, work: (uow: UnitOfWork) => Promise<T>) =>
  createUnitOfWorkRunner({ pool: pools.app }).run(
    "review_centre",
    createSystemContext(w.companyId, "review-schema-test"),
    work,
  );

/** The timesheet of a shift end, with its value computed where the check computes it. */
async function appSubmit(
  uow: UnitOfWork,
  w: World,
  id: string,
  shiftId: string,
  rate = "12.50",
  billable = 27000,
  changes: { header?: Row; sheet?: Row } = {},
) {
  await appInsert(uow, "review", "submissions", header(w, id, shiftId, changes.header));
  await appInsert(uow, "review", "timesheet_submissions", sheet(w, id, { worked_seconds: billable, ...changes.sheet }));
  const { gross_value: _computed, ...money } = price(w, id, { rate, worked_seconds: billable, billable_seconds: billable });
  await uow.tx.execute(
    sql`INSERT INTO review.timesheet_pricing
      (${sql.join(Object.keys(money).map((column) => sql.identifier(column)), sql`, `)}, gross_value)
      VALUES (${sql.join(Object.values(money).map((value) => sql`${value}`), sql`, `)},
        round(${rate}::numeric(10,2) * ${billable}::bigint / 3600, 2))`,
  );
}

const statusOf = async (id: string) =>
  (await rows<{ status: string }>("SELECT status FROM review.submissions WHERE submission_id = $1", [id])).map(
    (row) => row.status,
  );

describe("what the use cases do, as ledger_app", () => {
  it("accepts late hours: header, facts, price and approval in one transaction, never opened", async () => {
    const w = await world();
    const [id, shiftId] = [randomUUID(), await shift(w)];
    await asApp(w, async (uow) => {
      await appSubmit(uow, w, id, shiftId, "12.50", 27000, { sheet: { held_shift_id: shiftId } });
      await appSet(uow, "submissions", id, approved(w));
    });
    expect.soft(await statusOf(id)).toEqual(["approved"]);
  });

  it("corrects a rejected timesheet", async () => {
    const w = await world();
    const [first, second, shiftId] = [randomUUID(), randomUUID(), await shift(w)];
    await asApp(w, (uow) => appSubmit(uow, w, first, shiftId));
    await asApp(w, async (uow) => {
      await appInsert(uow, "review", "rejections", reasonRow(w, first));
      await appSet(uow, "submissions", first, rejected(w));
    });
    await asApp(w, (uow) =>
      appSubmit(uow, w, second, shiftId, "12.50", 27000, { header: { rejected_submission_ref: first } }),
    );
    expect(await statusOf(second)).toEqual(["pending_review"]);
  });

  it("repeats a header with ON CONFLICT DO NOTHING without being asked for a price again", async () => {
    const w = await world();
    const [id, shiftId] = [randomUUID(), await shift(w)];
    await asApp(w, (uow) => appSubmit(uow, w, id, shiftId));
    const row = header(w, id, shiftId);
    const inserted = await asApp(w, async (uow) => {
      const result = await uow.tx.execute(
        sql`INSERT INTO review.submissions
          (${sql.join(Object.keys(row).map((column) => sql.identifier(column)), sql`, `)})
          VALUES (${sql.join(Object.values(row).map((value) => sql`${value}`), sql`, `)})
          ON CONFLICT DO NOTHING RETURNING submission_id`,
      );
      return result.rows.length;
    });
    expect(inserted).toBe(0);
    expect(
      await attempt(() => asApp(w, (uow) => appInsert(uow, "review", "submissions", header(w, randomUUID(), shiftId)))),
    ).toBe("23505 submissions_live_shift_key");
  });

  it("opens, lowers the billable time and approves", async () => {
    const w = await world();
    const [id, shiftId] = [randomUUID(), await shift(w)];
    await asApp(w, (uow) => appSubmit(uow, w, id, shiftId));
    await asApp(w, (uow) => appSet(uow, "submissions", id, opened(w)));
    await asApp(w, async (uow) => {
      await appSet(uow, "timesheet_pricing", id, {
        billable_seconds: 3600,
        billable_adjustment_reason: "Left early",
      });
      await appSet(uow, "submissions", id, approved(w));
    });
    expect.soft(await statusOf(id)).toEqual(["approved"]);
  });

  it("rejects with a reason, and withdraws", async () => {
    const w = await world();
    const [first, second] = [randomUUID(), randomUUID()];
    const shifts = [await shift(w), await shift(w)];
    await asApp(w, (uow) => appSubmit(uow, w, first, shifts[0]!));
    await asApp(w, async (uow) => {
      await appInsert(uow, "review", "rejections", reasonRow(w, first));
      await appSet(uow, "submissions", first, rejected(w));
    });
    await asApp(w, (uow) => appSubmit(uow, w, second, shifts[1]!));
    await asApp(w, (uow) => appSet(uow, "submissions", second, withdrawn()));
    expect([await statusOf(first), await statusOf(second)]).toEqual([["rejected"], ["withdrawn"]]);
  });

  it("is stopped by the triggers without the right to call them", async () => {
    const w = await world();
    const [id, shiftId] = [randomUUID(), await shift(w)];
    await asApp(w, (uow) => appSubmit(uow, w, id, shiftId));
    await asApp(w, (uow) => appSet(uow, "submissions", id, opened(w)));
    expect.soft(await attempt(() => asApp(w, (uow) => appSet(uow, "submissions", id, withdrawn())))).toBe(
      refused("an opened submission cannot be withdrawn"),
    );
  });
});

describe("the late mark, a re-entry and the content pairs (§3.11b), as ledger_app", () => {
  /** A world with roles: the manager a PM, two CEOs, and the workers. */
  async function crewed() {
    const w = await world();
    const [ceoId, secondCeoId] = [randomUUID(), randomUUID()];
    for (const userId of [ceoId, secondCeoId]) {
      await add("identity.users", { company_id: w.companyId, user_id: userId, display_name: "Bo" });
    }
    for (const [userId, role] of [[w.managerId, "pm"], [ceoId, "ceo"], [secondCeoId, "ceo"], [w.workerId, "worker"], [w.otherId, "worker"]]) {
      await add("identity.user_roles", { company_id: w.companyId, user_id: userId, role });
    }
    return { ...w, ceoId, secondCeoId };
  }
  type Crewed = Awaited<ReturnType<typeof crewed>>;
  type Kind = "report" | "expense";

  /** A header and, unless told otherwise, its own row, in one transaction of ledger_app. */
  async function send(w: World, change: Row = {}, options: { shiftId?: string; alone?: boolean } = {}) {
    const id = randomUUID();
    const type: Kind = change.submission_type === "report" ? "report" : "expense";
    const row = header(w, id, options.shiftId ?? null, { submission_type: type, ...change });
    const result = await attempt(() =>
      asApp(w, async (uow) => {
        await appInsert(uow, "review", "submissions", row);
        if (!options.alone) await appInsert(uow, "review", `${type}_submissions`, content(w, id, type));
      }),
    );
    return { id, result };
  }

  async function sent(w: World, change: Row = {}, options: { shiftId?: string } = {}) {
    const made = await send(w, change, options);
    expect(made.result).toBe("accepted");
    return made.id;
  }

  const change = (w: World, id: string, values: Row) => attempt(() => asApp(w, (uow) => appSet(uow, "submissions", id, values)));
  const openBy = (w: World, id: string, userId: string) => change(w, id, { opened_at: new Date(), opened_by: userId });
  const approveBy = (w: World, id: string, userId: string) =>
    change(w, id, { status: "approved", decided_at: new Date(), decided_by: userId });
  const rejectBy = (w: World, id: string, userId: string) =>
    attempt(() =>
      asApp(w, async (uow) => {
        await appInsert(uow, "review", "rejections", reasonRow(w, id));
        await appSet(uow, "submissions", id, { status: "rejected", decided_at: new Date(), decided_by: userId });
      }),
    );

  /** The worker's own expense or report, rejected. */
  async function rejectedOfWorker(w: Crewed, type: Kind = "expense") {
    const shiftId = type === "report" ? await shift(w) : undefined;
    const id = await sent(w, { submission_type: type }, { shiftId });
    expect(await rejectBy(w, id, w.ceoId)).toBe("accepted");
    return { id, shiftId };
  }

  /** The worker's rejected expense, entered again by `senderId`. */
  async function reentry(w: Crewed, senderId: string) {
    const ref = (await rejectedOfWorker(w)).id;
    return sent(w, { submitter_id: senderId, work_of: w.workerId, rejected_submission_ref: ref });
  }

  const onlyCeo = refused("only a CEO opens or decides a re-entry they sent");
  const selfOpen = violates("submissions_self_open_check");
  const selfDecision = violates("submissions_self_decision_check");

  it("never lets the person whose work it is, nor an ordinary row's sender, open or decide it", async () => {
    const w = await crewed();
    for (const [id, who] of [
      [await reentry(w, w.managerId), w.workerId],
      [await sent(w), w.workerId],
    ] as const) {
      expect.soft(await openBy(w, id, who)).toBe(selfOpen);
      expect.soft(await rejectBy(w, id, who)).toBe(selfDecision);
      expect.soft(await openBy(w, id, w.ceoId)).toBe("accepted");
      expect.soft(await approveBy(w, id, who)).toBe(selfDecision);
      expect.soft(await approveBy(w, id, w.ceoId)).toBe("accepted");
    }
  });

  it("lets the sender of a re-entry open and decide it only as a CEO", async () => {
    const w = await crewed();
    const pm = await reentry(w, w.managerId);
    expect.soft(await openBy(w, pm, w.managerId)).toBe(onlyCeo);
    expect.soft(await rejectBy(w, pm, w.managerId)).toBe(onlyCeo);
    expect.soft(await openBy(w, pm, w.ceoId)).toBe("accepted");
    expect.soft(await approveBy(w, pm, w.managerId)).toBe(onlyCeo);
    expect.soft(await statusOf(pm)).toEqual(["pending_review"]);
    expect.soft(await approveBy(w, pm, w.ceoId)).toBe("accepted");

    const approvedByCeo = await reentry(w, w.ceoId);
    expect.soft(await openBy(w, approvedByCeo, w.ceoId)).toBe("accepted");
    expect.soft(await approveBy(w, approvedByCeo, w.ceoId)).toBe("accepted");
    expect.soft(await rejectBy(w, await reentry(w, w.ceoId), w.ceoId)).toBe("accepted");
  });

  it("asks the role only when the sender's name is set, so a demotion after the opening stops nobody else", async () => {
    const w = await crewed();
    const [first, second] = [await reentry(w, w.ceoId), await reentry(w, w.ceoId)];
    for (const id of [first, second]) expect.soft(await openBy(w, id, w.ceoId)).toBe("accepted");
    await rows("UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1", [w.ceoId]);
    expect.soft(await approveBy(w, first, w.ceoId)).toBe(onlyCeo);
    expect.soft(await approveBy(w, second, w.secondCeoId)).toBe("accepted");
  });

  it("holds a correction to the author of the rejected row, sent by them or entered again for them", async () => {
    const w = await crewed();
    const ref = (await rejectedOfWorker(w)).id;
    const by = (submitter_id: string, work_of: string | null) => ({ submitter_id, work_of, rejected_submission_ref: ref });
    for (const values of [by(w.managerId, w.otherId), by(w.managerId, null), by(w.otherId, null)]) {
      expect.soft((await send(w, values)).result).toBe(unrelated);
    }
    const first = await sent(w, by(w.managerId, w.workerId));
    expect.soft(await rejectBy(w, first, w.ceoId)).toBe("accepted");
    // The rejected re-entry is the worker's: not its sender's to take over.
    expect.soft((await send(w, { submitter_id: w.managerId, rejected_submission_ref: first })).result).toBe(unrelated);
    const again = await sent(w, { rejected_submission_ref: first });
    expect.soft(await change(w, again, { status: "withdrawn", withdrawn_at: new Date() })).toBe("accepted");
    await sent(w, { submitter_id: w.ceoId, work_of: w.workerId, rejected_submission_ref: first });
  });

  it("holds a report's shift to its author", async () => {
    const w = await crewed();
    const { id, shiftId } = await rejectedOfWorker(w, "report");
    const report = { submission_type: "report", submitter_id: w.managerId };
    expect.soft((await send(w, report, { shiftId })).result).toBe("23503 submissions_shift_id_fkey");
    await sent(w, { ...report, work_of: w.workerId, rejected_submission_ref: id }, { shiftId });
  });

  it("takes work_of only for another's report or expense that names a rejected row", async () => {
    const w = await crewed();
    const ref = (await rejectedOfWorker(w)).id;
    const workOf = violates("submissions_work_of_check");
    expect.soft((await send(w, { work_of: w.workerId, rejected_submission_ref: ref })).result).toBe(workOf);
    expect.soft((await send(w, { submitter_id: w.managerId, work_of: w.workerId })).result).toBe(workOf);
    const hours = { submission_type: "timesheet", submitter_id: w.managerId, work_of: w.workerId };
    const timesheet = header(w, randomUUID(), await shift(w), hours);
    expect.soft(await attempt(() => asApp(w, (uow) => appInsert(uow, "review", "submissions", timesheet)))).toBe(workOf);
  });

  it("marks an expense late once, at intake", async () => {
    const w = await crewed();
    const shiftId = await shift(w);
    expect.soft((await send(w, { submission_type: "report", arrived_late: true }, { shiftId })).result).toBe(
      violates("submissions_arrived_late_check"),
    );
    const id = await sent(w, { arrived_late: true });
    // ledger_app holds no update of the mark; the trigger stops the owner too.
    expect.soft(await change(w, id, { arrived_late: false })).toBe("42501 permission denied for table submissions");
    expect.soft(await update("submissions", id, { arrived_late: false })).toBe(refused("the content of a submission cannot change"));
    expect.soft(await rows("SELECT arrived_late, author_id FROM review.submissions WHERE submission_id = $1", [id])).toEqual([
      { arrived_late: true, author_id: w.workerId },
    ]);
  });

  it.each<[Kind, string]>([
    ["report", "a report needs its content"],
    ["expense", "an expense needs its content"],
  ])("refuses a %s header without its row at commit, and takes it with", async (type, message) => {
    const w = await crewed();
    const shiftId = type === "report" ? await shift(w) : undefined;
    const bare = await send(w, { submission_type: type }, { shiftId, alone: true });
    expect.soft(bare.result).toBe(refused(message));
    expect.soft(await statusOf(bare.id)).toEqual([]);
    await sent(w, { submission_type: type }, { shiftId });
  });
});

describe("the database proofs of §3.11a", () => {
  // The migration of D-47 by its text, whatever its number is after a renumbering.
  it("stops the move to pay by hours worked where a price was lowered under the old rule", async () => {
    const folder = new URL("../../../../migrations/", import.meta.url);
    const text = readdirSync(folder)
      .filter((name) => name.endsWith(".sql"))
      .map((name) => readFileSync(new URL(name, folder), "utf8"))
      .find((sqlText) => sqlText.includes("holds a gross value that is not rate times hours worked"))!;
    const block = text.slice(text.indexOf("DO $$"), text.indexOf("END $$;") + "END $$;".length);
    const w = await world();
    const [id, shiftId] = [randomUUID(), await shift(w)];
    const result = await together(async (query) => {
      // The old check back, before any row, so that nothing deferred is pending.
      await query("ALTER TABLE review.timesheet_pricing DROP CONSTRAINT timesheet_pricing_gross_check");
      await query(
        `ALTER TABLE review.timesheet_pricing ADD CONSTRAINT timesheet_pricing_gross_check
           CHECK (gross_value = round(rate * billable_seconds / 3600, 2)) NOT VALID`,
      );
      await insert(query, "review.submissions", header(w, id, shiftId));
      await insert(query, "review.timesheet_submissions", sheet(w, id));
      const low = { billable_seconds: 3600, gross_value: "12.50", billable_adjustment_reason: "Left early" };
      await insert(query, "review.timesheet_pricing", price(w, id, low));
      await query(block);
    });
    expect(result).toBe("P0001 review.timesheet_pricing holds a gross value that is not rate times hours worked");
    // Rolled back whole: the check in force is the new one.
    expect(
      await lines("SELECT pg_get_constraintdef(oid) AS line FROM pg_constraint WHERE conname = 'timesheet_pricing_gross_check'"),
    ).toEqual([expect.stringContaining("worked_seconds")]);
  });

  it("computes the gross value at a half penny as the check does", async () => {
    const w = await world();
    // 0.005 and 5.005 exactly: half away from zero.
    for (const [rate, gross] of [["0.01", "0.01"], ["10.01", "5.01"]] as const) {
      const [id, shiftId] = [randomUUID(), await shift(w)];
      await asApp(w, (uow) => appSubmit(uow, w, id, shiftId, rate, 1800));
      expect.soft(await rows("SELECT gross_value FROM review.timesheet_pricing WHERE submission_id = $1", [id])).toEqual([
        { gross_value: gross },
      ]);
    }
  });

  // The HTTP shift end that writes a timesheet is wired by M1c. Here the same thing happens in one
  // unit: the shift's rows and the submission, with a fault that only the deferred trigger sees.
  it("rolls back the whole shift end when a deferred trigger refuses at commit, as a fault of ours", async () => {
    const w = await world();
    const [id, shiftId] = [randomUUID(), randomUUID()];
    const [key, row] = shiftRows(w, shiftId, w.workerId);
    let caught: unknown;
    let reachedCommit = false;
    try {
      await asApp(w, async (uow) => {
        await appInsert(uow, "operational", "shift_keys", key);
        await appInsert(uow, "operational", "shifts", row);
        await appSubmit(uow, w, id, shiftId);
        await appSet(uow, "submissions", id, rejected(w));
        reachedCommit = true;
      });
    } catch (error) {
      caught = error;
    }
    expect(reachedCommit).toBe(true);
    expect(refusalOf(caught)).toBe(refused("a rejected submission needs its reason"));
    // Not an AppError, a lock timeout or a body fault, so the error handler answers 500.
    expect(caught).not.toBeInstanceOf(AppError);
    expect.soft(await statusOf(id)).toEqual([]);
    expect.soft(await rows("SELECT 1 FROM operational.shifts WHERE shift_id = $1", [shiftId])).toEqual([]);
  });
});

describe("direct costs (§3.11c, D-48)", () => {
  const direct = (w: World, id: string, change: Row = {}) =>
    header(w, id, null, { is_direct: true, submitter_id: w.managerId, ...change });
  const reasoned = (w: World, id: string, change: Row = {}) => ({
    ...content(w, id, "expense"),
    direct_reason: "Paid at the counter",
    ...change,
  });
  async function added(w: World, headerChange: Row = {}, contentChange: Row = {}) {
    const id = randomUUID();
    const result = await together(async (query) => {
      await insert(query, "review.submissions", direct(w, id, headerChange));
      await insert(query, "review.expense_submissions", reasoned(w, id, contentChange));
    });
    return { id, result };
  }
  const nothingWithoutOpening = refused("an unopened submission cannot be approved");

  it("is added, given its override reason and approved by its sender in one unit, unopened", async () => {
    const w = await world();
    const id = randomUUID();
    await asApp(w, async (uow) => {
      await appInsert(uow, "review", "submissions", direct(w, id));
      await appInsert(uow, "review", "expense_submissions", reasoned(w, id));
      await appSet(uow, "expense_submissions", id, { receipt_override_reason: "Lost" });
      await appSet(uow, "submissions", id, approved(w));
    });
    expect(await statusOf(id)).toEqual(["approved"]);
  });

  it("is not approved unopened in a later transaction, nor by another unopened", async () => {
    const w = await world();
    const { id, result } = await added(w);
    expect.soft(result).toBe("accepted");
    expect.soft(await attempt(() => asApp(w, (uow) => appSet(uow, "submissions", id, approved(w))))).toBe(
      nothingWithoutOpening,
    );
    const other = randomUUID();
    expect.soft(
      await together(async (query) => {
        await insert(query, "review.submissions", direct(w, other));
        await insert(query, "review.expense_submissions", reasoned(w, other));
        await query(...set("review.submissions", other, { ...approved(w), decided_by: w.workerId }));
      }),
    ).toBe(nothingWithoutOpening);
  });

  it("is opened and approved by its sender, never rejected by them", async () => {
    const w = await world();
    const { id } = await added(w);
    expect.soft(await update("submissions", id, opened(w))).toBe("accepted");
    expect.soft(await reject(w, id)).toBe(violates("submissions_self_decision_check"));
    expect.soft(await update("submissions", id, approved(w))).toBe("accepted");
  });

  it("is withdrawn after its sender opened it, not after another did, nor opened and withdrawn at once", async () => {
    const w = await world();
    const started = refused("an opened submission cannot be withdrawn");
    const own = (await added(w)).id;
    expect.soft(await update("submissions", own, { ...opened(w), ...withdrawn() })).toBe(started);
    expect.soft(await update("submissions", own, opened(w))).toBe("accepted");
    expect.soft(await update("submissions", own, withdrawn())).toBe("accepted");
    const theirs = (await added(w)).id;
    expect.soft(await update("submissions", theirs, { opened_at: new Date(), opened_by: w.otherId })).toBe("accepted");
    expect.soft(await update("submissions", theirs, withdrawn())).toBe(started);
  });

  it.each<[string, Row]>([
    ["a re-entry", { work_of: "other" }],
    ["sent from offline", { offline_queued: true }],
    ["from a device", { device_id: "phone" }],
  ])("is not %s", async (_name, change) => {
    const w = await world();
    const named = change.work_of === "other" ? { work_of: w.otherId } : change;
    expect((await added(w, named)).result).toBe(violates("submissions_direct_check"));
  });

  it("is a cost, and carries its reason exactly when direct", async () => {
    const w = await world();
    const needs = refused("an expense needs its content");
    expect.soft((await added(w, {}, { direct_reason: null })).result).toBe(needs);
    expect.soft((await added(w, { is_direct: false })).result).toBe(needs);
    expect.soft((await added(w, {}, { direct_reason: "" })).result).toBe(
      violates("expense_submissions_direct_reason_check"),
    );
    expect.soft((await added(w, {}, { assignment_removed_at: START })).result).toBe(needs);
    expect.soft((await headerOnly(w, null, { submission_type: "report", is_direct: true, submitter_id: w.managerId })).result).toBe(
      violates("submissions_direct_check"),
    );
  });

  it("is never corrected", async () => {
    const w = await world();
    const { id } = await added(w);
    await update("submissions", id, { opened_at: new Date(), opened_by: w.otherId });
    expect.soft(
      await together(async (query) => {
        await insert(query, "review.rejections", reasonRow(w, id));
        await query(...set("review.submissions", id, { ...rejected(w), decided_by: w.otherId }));
      }),
    ).toBe("accepted");
    const second = randomUUID();
    expect(
      (await headerOnly(w, null, { submission_id: second, submitter_id: w.managerId, rejected_submission_ref: id })).result,
    ).toBe(unrelated);
  });
});

describe("the catalogue of T4-13", () => {
  const TABLE = "'review.item_corrections'::regclass";

  it("has the specified columns, keys, checks and triggers", async () => {
    expect(
      await lines(
        `SELECT a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
                || CASE WHEN a.attnotnull THEN ' not null' ELSE '' END
                || COALESCE(' default ' || pg_get_expr(d.adbin, d.adrelid), '') AS line
           FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
          WHERE a.attrelid = ${TABLE} AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
      ),
    ).toEqual([
      "correction_id uuid not null", "company_id uuid not null", "submission_id uuid not null",
      "correction_no integer not null", "corrected_by uuid not null", "reason text not null",
      "changes jsonb not null", "corrected_at timestamp with time zone not null default clock_timestamp()",
    ]);
    expect(
      await lines(`SELECT conname AS line FROM pg_constraint WHERE conrelid = ${TABLE} ORDER BY conname COLLATE "C"`),
    ).toEqual([
      "item_corrections_changes_check",
      "item_corrections_company_id_fkey",
      "item_corrections_corrected_by_fkey",
      "item_corrections_no_check",
      "item_corrections_pkey",
      "item_corrections_reason_check",
      "item_corrections_sequence_key",
      "item_corrections_submission_id_fkey",
    ]);
    expect(
      await lines(`SELECT pg_get_constraintdef(oid) AS line FROM pg_constraint WHERE conname = 'item_corrections_no_check'`),
    ).toEqual(["CHECK (((correction_no >= 1) AND (correction_no <= 100)))"]);
    expect(
      await lines(
        `SELECT tgname AS line FROM pg_trigger WHERE tgrelid = ${TABLE} AND NOT tgisinternal ORDER BY tgname COLLATE "C"`,
      ),
    ).toEqual([
      "item_corrections_insert_rule",
      "item_corrections_no_delete",
      "item_corrections_no_truncate",
      "item_corrections_no_update",
    ]);
  });
});
