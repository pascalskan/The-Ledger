import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestPools, type DbPool, type TestPools } from "../../../platform/testing/index";

// §3.10: what each runtime role can really do, tried as that role, and the complete privilege list
// of the schema. Only ledger_app holds anything.

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

/** The SQLSTATE that refused the statement, or "ok". */
async function outcome(pool: DbPool, sql: string): Promise<string> {
  try {
    await pool.withClient((client) => client.query(sql));
    return "ok";
  } catch (error) {
    return (error as { code: string }).code;
  }
}

async function lines(sql: string): Promise<string[]> {
  return pools.owner.withClient(async (client) => (await client.query(sql)).rows.map((row) => (row as { line: string }).line));
}

const words = (list: string) => list.split(" ").filter(Boolean).sort();

const TABLES = [
  {
    table: "rejections",
    insert: words("company_id submission_id reason"),
    update: [] as string[],
  },
  {
    table: "submissions",
    insert: words(
      "company_id submission_id submission_type job_id submitter_id shift_id requires_ceo rejected_submission_ref captured_at offline_queued device_id arrived_late work_of is_direct",
    ),
    update: words("status opened_at opened_by decided_at decided_by withdrawn_at"),
  },
  {
    table: "timesheet_pricing",
    insert: words(
      "company_id submission_id worked_seconds rate rate_currency rate_source rate_set_by billable_seconds gross_value",
    ),
    update: words("billable_seconds billable_adjustment_reason"),
  },
  {
    table: "timesheet_submissions",
    insert: words(
      "company_id submission_id worker_id assignment_id started_at ended_at break_minutes worked_seconds notes pm_closed pm_closed_by pm_close_reason recorded_by start_received_at end_received_at removed_at held_shift_id starts_before_assignment ends_after_removal ends_after_completion",
    ),
    update: [] as string[],
  },
  {
    table: "report_submissions",
    insert: words("company_id submission_id work_summary"),
    update: [] as string[],
  },
  {
    table: "report_stock_lines",
    insert: words("company_id submission_id line_no stock_item_id quantity unit notes"),
    update: [] as string[],
  },
  {
    table: "report_equipment_lines",
    insert: words("company_id submission_id line_no asset_id duration_minutes notes"),
    update: [] as string[],
  },
  {
    table: "report_qa_observations",
    insert: words("company_id submission_id observation_no observation_type description"),
    update: [] as string[],
  },
  {
    table: "expense_submissions",
    insert: words(
      "company_id submission_id amount currency category date_incurred description billable_to_client source_issue_id assignment_removed_at direct_reason",
    ),
    update: words("receipt_override_reason"),
  },
  {
    table: "issue_logs",
    insert: words(
      "company_id issue_id job_id site_id reported_by issue_type severity title description cost_request captured_at offline_queued device_id assignment_removed_at",
    ),
    update: words(
      "status acknowledged_at acknowledged_by in_progress_at in_progress_by resolved_at resolved_by resolution_note closed_at closed_by close_reason",
    ),
  },
  {
    table: "files",
    insert: words(
      "company_id file_id submission_id issue_id purpose observation_no position content_type byte_size storage_key copied_from_file_id uploaded_by uploaded_at",
    ),
    update: words("storage_key uploaded_at"),
  },
  {
    table: "item_corrections",
    insert: words("company_id correction_id submission_id correction_no corrected_by reason changes"),
    update: [] as string[],
  },
  {
    table: "submission_limit_notices",
    insert: words("company_id notice_id account_id job_id notice_date limit_code"),
    update: [] as string[],
  },
];

const ROLES = ["ledger_app", "ledger_worker", "ledger_runtime"];

describe("the privileges of the review schema", () => {
  it("gives the schema's use to ledger_app alone", async () => {
    expect(
      await lines(
        `SELECT COALESCE(r.rolname, 'PUBLIC') || ' ' || a.privilege_type AS line
           FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a LEFT JOIN pg_roles r ON r.oid = a.grantee
          WHERE n.nspname = 'review' AND a.grantee <> n.nspowner ORDER BY 1`,
      ),
    ).toEqual(["ledger_app USAGE"]);
  });

  it("gives SELECT on every table to ledger_app, and no other table privilege to anyone", async () => {
    expect(
      await lines(
        `SELECT c.relname || ' ' || COALESCE(r.rolname, 'PUBLIC') || ' ' || a.privilege_type AS line
           FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a LEFT JOIN pg_roles r ON r.oid = a.grantee
          WHERE c.relnamespace = 'review'::regnamespace AND a.grantee <> c.relowner ORDER BY 1`,
      ),
    ).toEqual(TABLES.map((t) => `${t.table} ledger_app SELECT`).sort());
  });

  it("gives exactly the columns of §3.10, to ledger_app", async () => {
    const actual = await lines(
      `SELECT c.relname || ' ' || COALESCE(r.rolname, 'PUBLIC') || ' ' || x.privilege_type || ' ' || a.attname AS line
         FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
        CROSS JOIN LATERAL aclexplode(a.attacl) x LEFT JOIN pg_roles r ON r.oid = x.grantee
        WHERE c.relnamespace = 'review'::regnamespace`,
    );
    const expected = TABLES.flatMap((t) => [
      ...t.insert.map((column) => `${t.table} ledger_app INSERT ${column}`),
      ...t.update.map((column) => `${t.table} ledger_app UPDATE ${column}`),
    ]);
    expect([...actual].sort()).toEqual(expected.sort());
  });

  it.each(ROLES)("lets %s delete and truncate nothing", async (role) => {
    for (const { table } of TABLES) {
      expect(
        await lines(
          `SELECT concat(has_table_privilege('${role}', 'review.${table}', 'DELETE'), ' ',
                         has_table_privilege('${role}', 'review.${table}', 'TRUNCATE')) AS line`,
        ),
      ).toEqual(["f f"]);
    }
  });

  it("refuses the worker everything, tried as the worker", async () => {
    for (const { table } of TABLES) {
      expect(await outcome(pools.worker, `SELECT 1 FROM review.${table}`), table).toBe("42501");
      expect(await outcome(pools.worker, `INSERT INTO review.${table} DEFAULT VALUES`), table).toBe("42501");
    }
  });

  it("refuses ledger_app the columns of part 4.2 that the database alone writes, or a later command", async () => {
    for (const statement of [
      "INSERT INTO review.issue_logs (status) VALUES (DEFAULT)",
      "INSERT INTO review.issue_logs (created_at) VALUES (DEFAULT)",
      "INSERT INTO review.issue_logs (created_xact) VALUES (DEFAULT)",
      "INSERT INTO review.expense_submissions (receipt_override_reason) VALUES (NULL)",
      "INSERT INTO review.files (created_at) VALUES (DEFAULT)",
      "INSERT INTO review.files (erased_at) VALUES (NULL)",
      "INSERT INTO review.submission_limit_notices (first_hit_at) VALUES (DEFAULT)",
      "UPDATE review.issue_logs SET title = 'x'",
      "UPDATE review.files SET erased_at = NULL",
      "UPDATE review.expense_submissions SET amount = 1",
      "UPDATE review.report_submissions SET work_summary = 'x'",
      "UPDATE review.submission_limit_notices SET limit_code = 'items_day'",
    ]) {
      expect(await outcome(pools.app, statement), statement).toBe("42501");
    }
  });

  it("refuses ledger_app a column it does not hold, tried as ledger_app", async () => {
    for (const { table } of TABLES) {
      expect(await outcome(pools.app, `SELECT 1 FROM review.${table}`), table).toBe("ok");
      expect(await outcome(pools.app, `DELETE FROM review.${table}`), table).toBe("42501");
      expect(await outcome(pools.app, `TRUNCATE review.${table} CASCADE`), table).toBe("42501");
    }
    // Naming a withheld column needs its privilege, even with DEFAULT: a row is born pending.
    for (const column of ["status", "submitted_at", "created_xact", "decided_xact", "opened_at", "author_id"]) {
      expect(await outcome(pools.app, `INSERT INTO review.submissions (${column}) VALUES (DEFAULT)`), column).toBe("42501");
    }
    expect(await outcome(pools.app, "INSERT INTO review.rejections (created_at) VALUES (DEFAULT)")).toBe("42501");
    expect(await outcome(pools.app, "INSERT INTO review.timesheet_pricing (billable_adjustment_reason) VALUES (NULL)")).toBe(
      "42501",
    );
    for (const sql of [
      "UPDATE review.submissions SET requires_ceo = false",
      "UPDATE review.submissions SET decided_xact = NULL",
      "UPDATE review.timesheet_pricing SET rate = 1",
      "UPDATE review.timesheet_submissions SET notes = NULL",
      "UPDATE review.rejections SET reason = 'x'",
    ]) {
      expect(await outcome(pools.app, sql), sql).toBe("42501");
    }
  });
});
