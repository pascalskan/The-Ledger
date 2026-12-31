import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestPools, seedCompanies, type TestPools } from "../../../platform/testing/index";

// The catalogue, checks, keys and triggers of part 3.2's tables (§3.6, §3.7, §3.12, §3.13). Rows are
// written as the owner, whom no grant stops. The grants are in grants.db.test.ts.

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

async function rows<T = Record<string, string>>(sql: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(sql, values)).rows as T[]);
}

async function lines(sql: string): Promise<string[]> {
  return (await rows<{ line: string }>(sql)).map((row) => row.line);
}

/** The SQLSTATE and constraint that refused the statement, or "accepted". */
async function outcome(sql: string, values: unknown[] = []): Promise<string> {
  try {
    await rows(sql, values);
    return "accepted";
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return constraint === undefined ? String(code) : `${code} ${constraint}`;
  }
}

type Row = Record<string, unknown>;

const insert = (table: string, row: Row) => {
  const columns = Object.keys(row);
  return outcome(
    `INSERT INTO operational.${table} (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
    Object.values(row),
  );
};

async function add(table: string, row: Row): Promise<void> {
  expect(await insert(table, row), table).toBe("accepted");
}

/** A company with a user who is every person, a client, a site and that user's worker profile. */
async function world() {
  const [companyId, userId, clientId, siteId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await seedCompanies(pools.owner, companyId);
  await rows("INSERT INTO identity.users (company_id, user_id, display_name) VALUES ($1, $2, 'Ada')", [companyId, userId]);
  await rows("INSERT INTO operational.clients (company_id, client_id, name, created_by) VALUES ($1, $2, 'A', $3)", [
    companyId, clientId, userId,
  ]);
  await rows(
    `INSERT INTO operational.sites (company_id, site_id, client_id, name, address_street, address_city,
       address_postcode, address_country, site_type, created_by)
     VALUES ($1, $2, $3, 'D', 'S', 'C', 'P', 'GB', 'other', $4)`,
    [companyId, siteId, clientId, userId],
  );
  await rows(
    "INSERT INTO operational.worker_profiles (company_id, user_id, classification, created_by) VALUES ($1, $2, 'employee', $2)",
    [companyId, userId],
  );
  return { companyId, userId, clientId, siteId };
}

type World = Awaited<ReturnType<typeof world>>;

const job = (w: World, change: Row = {}): Row => ({
  company_id: w.companyId,
  job_id: randomUUID(),
  client_id: w.clientId,
  site_id: w.siteId,
  title: "Clean",
  assigned_pm_id: w.userId,
  scheduled_date: "2026-03-01",
  created_by: w.userId,
  ...change,
});

/** What the checks require of a job in each status. */
function inStatus(w: World, status: string): Row {
  const now = new Date();
  const done = status === "pending_closure" || status === "closed";
  return {
    status,
    completed_at: done ? now : null,
    closed_at: status === "closed" ? now : null,
    closed_by: status === "closed" ? w.userId : null,
    cancelled_at: status === "cancelled" ? now : null,
    cancelled_by: status === "cancelled" ? w.userId : null,
  };
}

async function newJob(w: World, change: Row = {}): Promise<string> {
  const row = job(w, change);
  await add("jobs", row);
  return row.job_id as string;
}

/** A removal whose grace period is this long. */
const removedFor = (w: World, hours: number): Row => ({
  removed_at: new Date("2999-01-01"),
  removed_by: w.userId,
  items_until: new Date(Date.parse("2999-01-01") + hours * 3_600_000),
});
const assignment = (w: World, jobId: unknown, change: Row = {}): Row => ({
  company_id: w.companyId,
  job_id: jobId,
  worker_id: w.userId,
  assigned_by: w.userId,
  ...change,
});

const jobRate = (w: World, jobId: unknown, change: Row = {}): Row => ({
  company_id: w.companyId,
  job_id: jobId,
  worker_id: w.userId,
  rate: "12.50",
  rate_currency: "GBP",
  set_by: w.userId,
  ...change,
});

const rateRequest = (w: World, jobId: unknown, change: Row = {}): Row => ({
  company_id: w.companyId,
  request_id: randomUUID(),
  kind: "normal",
  job_id: jobId,
  worker_id: w.userId,
  amount: "12.50",
  currency: "GBP",
  requested_by: w.userId,
  ...change,
});

const cancellation = (w: World, jobId: unknown, change: Row = {}): Row => ({
  company_id: w.companyId,
  request_id: randomUUID(),
  job_id: jobId,
  reason: "No longer wanted",
  requested_by: w.userId,
  ...change,
});

const decided = (w: World, status: string): Row => ({ status, decided_by: w.userId, decided_at: new Date() });

const TABLES = ["cancellation_requests", "job_assignments", "job_worker_rates", "jobs", "rate_requests"];
const PART_3_2 = `(${TABLES.map((name) => `'operational.${name}'::regclass`).join(",")})`;

describe("the catalogue of part 3.2", () => {
  it("leaves the schema with exactly these tables", async () => {
    expect(
      await lines(
        `SELECT c.relname AS line FROM pg_class c
          WHERE c.relnamespace = 'operational'::regnamespace AND c.relkind NOT IN ('S','i') ORDER BY c.relname COLLATE "C"`,
      ),
    ).toEqual([
      "cancellation_requests", "clients", "held_shifts", "job_assignments", "job_deliverables", "job_milestones",
      "job_worker_rates", "jobs", "limit_lifts", "pm_profiles", "previous_addresses", "rate_requests", "shift_keys", "shifts", "site_contacts", "sites", "worker_profiles",
      "worker_rates",
    ]);
  });

  it("holds money only in the two rate tables and the rate requests (§4.4)", async () => {
    expect(
      await lines(
        `SELECT c.relname || '.' || a.attname AS line
           FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid AND c.relkind NOT IN ('S','i')
          WHERE c.relnamespace = 'operational'::regnamespace AND a.attnum > 0 AND NOT a.attisdropped
            AND (a.atttypid = 'numeric'::regtype OR a.attname ~ '(rate$|amount|currency|price|cost|revenue)')
          ORDER BY 1`,
      ),
    ).toEqual([
      "job_worker_rates.rate", "job_worker_rates.rate_currency", "rate_requests.amount", "rate_requests.currency",
      "worker_rates.rate", "worker_rates.rate_currency",
    ]);
  });

  it("has the specified indexes, partial ones with their predicate", async () => {
    const actual = await lines(
      `SELECT c.relname || CASE WHEN i.indisunique THEN ' unique ' ELSE ' ' END
              || regexp_replace(pg_get_indexdef(i.indexrelid), '^.* USING btree ', '') AS line
         FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
        WHERE i.indrelid IN ${PART_3_2} ORDER BY c.relname COLLATE "C"`,
    );
    const pending = "WHERE (status = 'pending'::text)";
    expect(actual).toEqual([
      `cancellation_requests_company_id_job_id_pending_idx (company_id, job_id) ${pending}`,
      `cancellation_requests_company_id_requested_at_request_id_idx (company_id, requested_at, request_id)`,
      `cancellation_requests_company_id_requested_by_requested_at_idx (company_id, requested_by, requested_at, request_id)`,
      `cancellation_requests_pending_key unique (company_id, requested_by, job_id) ${pending}`,
      `cancellation_requests_pending_queue_idx (company_id, requested_at, request_id) ${pending}`,
      `cancellation_requests_pkey unique (company_id, request_id)`,
      `job_assignments_company_id_job_id_worker_id_idx (company_id, job_id, worker_id)`,
      `job_assignments_company_id_worker_id_idx (company_id, worker_id) WHERE (removed_at IS NULL)`,
      `job_assignments_company_id_worker_id_items_until_job_id_idx (company_id, worker_id, items_until, job_id) WHERE (removed_at IS NOT NULL)`,
      `job_assignments_current_key unique (company_id, job_id, worker_id) WHERE (removed_at IS NULL)`,
      `job_assignments_pkey unique (company_id, assignment_id)`,
      `job_assignments_shift_key unique (company_id, assignment_id, job_id, worker_id)`,
      `job_worker_rates_company_id_job_id_worker_id_set_at_idx (company_id, job_id, worker_id, set_at)`,
      `job_worker_rates_pkey unique (company_id, job_rate_id)`,
      `jobs_company_id_assigned_pm_id_scheduled_date_idx (company_id, assigned_pm_id, scheduled_date, job_id)`,
      `jobs_company_id_assigned_pm_id_status_job_id_idx (company_id, assigned_pm_id, status, job_id)`,
      `jobs_company_id_client_id_scheduled_date_idx (company_id, client_id, scheduled_date, job_id)`,
      `jobs_company_id_scheduled_date_job_id_idx (company_id, scheduled_date, job_id)`,
      `jobs_company_id_site_id_scheduled_date_idx (company_id, site_id, scheduled_date, job_id)`,
      `jobs_company_id_status_scheduled_date_idx (company_id, status, scheduled_date, job_id)`,
      `jobs_job_id_site_id_client_id_key unique (company_id, job_id, site_id, client_id)`,
      `jobs_pkey unique (company_id, job_id)`,
      `rate_requests_company_id_job_id_pending_idx (company_id, job_id) ${pending}`,
      `rate_requests_company_id_requested_at_request_id_idx (company_id, requested_at, request_id)`,
      `rate_requests_company_id_requested_by_requested_at_idx (company_id, requested_by, requested_at, request_id)`,
      expect.stringContaining("rate_requests_pending_normal_key unique (company_id, requested_by, worker_id) WHERE"),
      `rate_requests_pending_queue_idx (company_id, requested_at, request_id) ${pending}`,
      expect.stringContaining("rate_requests_pending_special_key unique (company_id, requested_by, job_id, worker_id) WHERE"),
      `rate_requests_pkey unique (company_id, request_id)`,
    ]);
  });

  it("has the specified columns, types, nullability and defaults", async () => {
    const actual = await lines(
      `SELECT c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
              || CASE WHEN a.attnotnull THEN ' not null' ELSE ' null' END
              || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '')
              || CASE WHEN a.attidentity = 'a' THEN ' identity' ELSE '' END AS line
         FROM pg_attribute a
         JOIN pg_class c ON c.oid = a.attrelid
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE c.oid IN ${PART_3_2} AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY c.relname COLLATE "C", a.attnum`,
    );
    const time = "timestamp with time zone";
    const uuid = (name: string) => `${name} uuid not null`;
    const made = (name: string) => `${name} uuid not null default gen_random_uuid()`;
    const text = (name: string) => `${name} text not null`;
    const nullable = (name: string, type = "text") => `${name} ${type} null`;
    const stamped = (name: string) => `${name} ${time} not null default clock_timestamp()`;
    const state = (value: string) => `status text not null default '${value}'::text`;
    const decision = [nullable("decided_by", "uuid"), nullable("decided_at", time), nullable("decision_note")];
    const expected: Record<string, string[]> = {
      cancellation_requests: [
        uuid("request_id"), uuid("company_id"), uuid("job_id"), text("reason"), uuid("requested_by"),
        stamped("requested_at"), state("pending"), ...decision, stamped("created_at"), stamped("updated_at"),
      ],
      job_assignments: [
        made("assignment_id"), uuid("company_id"), uuid("job_id"), uuid("worker_id"), uuid("assigned_by"),
        stamped("assigned_at"), nullable("removed_by", "uuid"), nullable("removed_at", time), stamped("updated_at"),
        nullable("items_until", time),
      ],
      job_worker_rates: [
        made("job_rate_id"), uuid("company_id"), uuid("job_id"), uuid("worker_id"), "rate numeric(10,2) null",
        text("rate_currency"), uuid("set_by"), stamped("set_at"), "seq bigint not null identity",
      ],
      jobs: [
        uuid("job_id"), uuid("company_id"), uuid("client_id"), uuid("site_id"), text("title"), nullable("description"),
        state("draft"), uuid("assigned_pm_id"), "scheduled_date date not null", nullable("scheduled_end_date", "date"),
        nullable("completed_at", time), nullable("closed_at", time), nullable("closed_by", "uuid"),
        nullable("closure_notes"), nullable("cancelled_at", time), nullable("cancelled_by", "uuid"),
        nullable("cancellation_reason"), uuid("created_by"), stamped("created_at"), stamped("updated_at"),
      ],
      rate_requests: [
        uuid("request_id"), uuid("company_id"), text("kind"), uuid("job_id"), uuid("worker_id"),
        "amount numeric(10,2) not null", text("currency"), nullable("note"), uuid("requested_by"),
        stamped("requested_at"), state("pending"), ...decision, nullable("rate_id", "uuid"),
        nullable("job_rate_id", "uuid"), stamped("created_at"), stamped("updated_at"),
      ],
    };
    expect(actual).toEqual(Object.entries(expected).flatMap(([table, list]) => list.map((c) => `${table}.${c}`)));
  });

  it("has the specified primary, unique and foreign keys, each holding company_id", async () => {
    const actual = await lines(
      `SELECT c.relname || ' ' || k.conname || ' ' || pg_get_constraintdef(k.oid) AS line
         FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
        WHERE c.oid IN ${PART_3_2} AND k.contype IN ('p','u','f')
        ORDER BY c.relname COLLATE "C", k.conname COLLATE "C"`,
    );
    const companyKey = "company_id_fkey FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT";
    const userKey = (column: string) =>
      `${column}_fkey FOREIGN KEY (company_id, ${column}) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT`;
    const key = (column: string, table: string, target: string) =>
      `${column}_fkey FOREIGN KEY (company_id, ${column}) REFERENCES operational.${table}(company_id, ${target}) ON DELETE RESTRICT`;
    const primary = (column: string) => `pkey PRIMARY KEY (company_id, ${column})`;
    const jobKey = key("job_id", "jobs", "job_id");
    const workerKey = key("worker_id", "worker_profiles", "user_id");
    const expected: Record<string, string[]> = {
      cancellation_requests: [companyKey, userKey("decided_by"), jobKey, primary("request_id"), userKey("requested_by")],
      job_assignments: [
        userKey("assigned_by"), companyKey, jobKey, primary("assignment_id"), userKey("removed_by"),
        "shift_key UNIQUE (company_id, assignment_id, job_id, worker_id)", workerKey,
      ],
      job_worker_rates: [companyKey, jobKey, primary("job_rate_id"), userKey("set_by"), workerKey],
      jobs: [
        userKey("assigned_pm_id"), userKey("cancelled_by"), userKey("closed_by"), companyKey, userKey("created_by"),
        "job_id_site_id_client_id_key UNIQUE (company_id, job_id, site_id, client_id)", primary("job_id"),
        "site_id_fkey FOREIGN KEY (company_id, site_id, client_id) REFERENCES operational.sites(company_id, site_id, client_id) ON DELETE RESTRICT",
      ],
      rate_requests: [
        companyKey, userKey("decided_by"), jobKey, key("job_rate_id", "job_worker_rates", "job_rate_id"),
        primary("request_id"), key("rate_id", "worker_rates", "rate_id"), userKey("requested_by"), workerKey,
      ],
    };
    expect(actual).toEqual(
      Object.entries(expected).flatMap(([table, list]) => list.map((tail) => `${table} ${table}_${tail}`)),
    );
  });
});

describe("the CHECK constraints and unique keys, on bad rows", () => {
  const long = (n: number) => "a".repeat(n);

  it("accepts every value at its limit", async () => {
    const w = await world();
    const jobId = await newJob(w, {
      title: long(200), description: `a\n${long(3998)}`,
      scheduled_date: "2026-01-01", scheduled_end_date: "2028-12-31",
    });
    await newJob(w, { ...inStatus(w, "closed"), closure_notes: long(4000) });
    await newJob(w, { ...inStatus(w, "cancelled"), cancellation_reason: long(1000) });
    await add("job_assignments", assignment(w, jobId, { ...removedFor(w, 0) }));
    await add("job_assignments", assignment(w, jobId, { ...removedFor(w, 720) }));
    await add("job_worker_rates", jobRate(w, jobId, { rate: "99999999.99" }));
    await add("job_worker_rates", jobRate(w, jobId, { rate: null }));
    await add("rate_requests", rateRequest(w, jobId, { note: long(1000), ...decided(w, "declined"), decision_note: long(1000) }));
    await add("cancellation_requests", cancellation(w, jobId, { reason: long(1000) }));
  });

  it("refuses each bad value by name", async () => {
    const w = await world();
    const jobId = await newJob(w);
    const bad: [string, (change: Row) => Row, [string, Row][]][] = [
      ["jobs", (change) => job(w, change), [
        ["title", { title: "" }], ["title", { title: long(201) }], ["title", { title: "a\nb" }],
        ["description", { description: long(4001) }], ["description", { description: "a\tb" }],
        ["status", { status: "completed" }],
        ["end_date", { scheduled_end_date: "2026-02-28" }],
        ["end_date", { scheduled_date: "2026-01-01", scheduled_end_date: "2029-01-01" }],
        ["completed_at", { completed_at: new Date() }],
        ["completed_at", { ...inStatus(w, "pending_closure"), completed_at: null }],
        ["closed", { ...inStatus(w, "closed"), closed_by: null }],
        ["closed", { closed_at: new Date(), closed_by: w.userId }],
        ["closure_notes", { closure_notes: "n" }],
        ["closure_notes", { ...inStatus(w, "closed"), closure_notes: long(4001) }],
        ["cancelled", { ...inStatus(w, "cancelled"), cancelled_by: null }],
        ["cancelled", { cancellation_reason: "r" }],
        ["cancelled", { ...inStatus(w, "cancelled"), cancellation_reason: long(1001) }],
      ]],
      ["job_assignments", (change) => assignment(w, jobId, change), [
        ["items_until", { removed_at: new Date("2999-01-01"), removed_by: w.userId }],
        ["items_until", { items_until: new Date("2999-01-01") }],
        ["items_until", { ...removedFor(w, -1) }],
        ["items_until", { ...removedFor(w, 721) }],
        ["removed", { removed_at: new Date("2999-01-01"), items_until: new Date("2999-01-01") }],
        ["removed", { removed_by: w.userId }],
        ["removed", { ...removedFor(w, 72), removed_at: new Date("2000-01-01"), items_until: new Date("2000-01-02") }],
      ]],
      ["job_worker_rates", (change) => jobRate(w, jobId, change), [
        ["rate", { rate: "0" }], ["rate", { rate: "NaN" }], ["rate_currency", { rate_currency: "EUR" }],
      ]],
      ["rate_requests", (change) => rateRequest(w, jobId, change), [
        ["kind", { kind: "base" }], ["amount", { amount: "0" }], ["amount", { amount: "NaN" }],
        ["currency", { currency: "EUR" }], ["note", { note: "" }], ["note", { note: long(1001) }],
        ["status", { ...decided(w, "open") }],
        ["decision", { status: "declined" }],
        ["decision", { decided_by: w.userId, decided_at: new Date() }],
        ["decision", { ...decided(w, "declined"), decided_by: null }],
        ["decision", { decision_note: "n" }],
        ["decision", { ...decided(w, "declined"), decision_note: long(1001) }],
        // An approval links the row of its kind.
        ["decision", { ...decided(w, "approved") }],
        ["decision", { ...decided(w, "approved"), job_rate_id: randomUUID() }],
        ["decision", { ...decided(w, "declined"), rate_id: randomUUID() }],
        ["decision", { rate_id: randomUUID() }],
      ]],
      ["cancellation_requests", (change) => cancellation(w, jobId, change), [
        ["reason", { reason: "" }], ["reason", { reason: long(1001) }], ["status", { ...decided(w, "open") }],
        ["decision", { status: "approved" }], ["decision", { decision_note: "n" }],
      ]],
    ];
    for (const [table, row, cases] of bad) {
      for (const [check, change] of cases) {
        expect(await insert(table, row(change)), `${table} ${JSON.stringify(change)}`).toBe(
          `23514 ${table}_${check}_check`,
        );
      }
    }
  });

  it("allows one current assignment and one pending request of a kind for a target", async () => {
    const w = await world();
    const [first, second] = [await newJob(w), await newJob(w)];
    await add("job_assignments", assignment(w, first));
    expect(await insert("job_assignments", assignment(w, first))).toBe("23505 job_assignments_current_key");
    await add("job_assignments", assignment(w, second));
    await add("job_assignments", assignment(w, first, { ...removedFor(w, 72) }));

    // A normal request is one for each worker, whatever the job; a special one for each job.
    await add("rate_requests", rateRequest(w, first));
    expect(await insert("rate_requests", rateRequest(w, second))).toBe("23505 rate_requests_pending_normal_key");
    await add("rate_requests", rateRequest(w, first, { kind: "special" }));
    await add("rate_requests", rateRequest(w, second, { kind: "special" }));
    expect(await insert("rate_requests", rateRequest(w, first, { kind: "special" }))).toBe(
      "23505 rate_requests_pending_special_key",
    );
    await add("rate_requests", rateRequest(w, first, decided(w, "withdrawn")));

    await add("cancellation_requests", cancellation(w, first));
    expect(await insert("cancellation_requests", cancellation(w, first))).toBe("23505 cancellation_requests_pending_key");
    await add("cancellation_requests", cancellation(w, second));
    await add("cancellation_requests", cancellation(w, first, decided(w, "declined")));
  });

  it("refuses each reference across companies, by key name, and a client that is not the site's", async () => {
    const [a, b] = [await world(), await world()];
    const [own, other] = [await newJob(a), await newJob(b)];
    const otherClient = randomUUID();
    await rows("INSERT INTO operational.clients (company_id, client_id, name, created_by) VALUES ($1, $2, 'B', $3)", [
      a.companyId, otherClient, a.userId,
    ]);
    const cases: [string, Row, string][] = [
      ["jobs", job(a, { client_id: otherClient }), "jobs_site_id_fkey"],
      ["jobs", job(a, { site_id: b.siteId, client_id: b.clientId }), "jobs_site_id_fkey"],
      ["jobs", job(a, { assigned_pm_id: b.userId }), "jobs_assigned_pm_id_fkey"],
      ["jobs", job(a, { created_by: b.userId }), "jobs_created_by_fkey"],
      ["jobs", job(a, { ...inStatus(a, "closed"), closed_by: b.userId }), "jobs_closed_by_fkey"],
      ["jobs", job(a, { ...inStatus(a, "cancelled"), cancelled_by: b.userId }), "jobs_cancelled_by_fkey"],
      ["job_assignments", assignment(a, other), "job_assignments_job_id_fkey"],
      ["job_assignments", assignment(a, own, { worker_id: b.userId }), "job_assignments_worker_id_fkey"],
      ["job_assignments", assignment(a, own, { assigned_by: b.userId }), "job_assignments_assigned_by_fkey"],
      ["job_worker_rates", jobRate(a, other), "job_worker_rates_job_id_fkey"],
      ["job_worker_rates", jobRate(a, own, { worker_id: b.userId }), "job_worker_rates_worker_id_fkey"],
      ["job_worker_rates", jobRate(a, own, { set_by: b.userId }), "job_worker_rates_set_by_fkey"],
      ["rate_requests", rateRequest(a, other), "rate_requests_job_id_fkey"],
      ["rate_requests", rateRequest(a, own, { worker_id: b.userId }), "rate_requests_worker_id_fkey"],
      ["rate_requests", rateRequest(a, own, { requested_by: b.userId }), "rate_requests_requested_by_fkey"],
      ["rate_requests", rateRequest(a, own, { ...decided(a, "approved"), rate_id: randomUUID() }), "rate_requests_rate_id_fkey"],
      ["rate_requests", rateRequest(a, own, { kind: "special", ...decided(a, "approved"), job_rate_id: randomUUID() }), "rate_requests_job_rate_id_fkey"],
      ["cancellation_requests", cancellation(a, other), "cancellation_requests_job_id_fkey"],
      ["cancellation_requests", cancellation(a, own, { requested_by: b.userId }), "cancellation_requests_requested_by_fkey"],
      ["cancellation_requests", cancellation(a, own, { ...decided(a, "declined"), decided_by: b.userId }), "cancellation_requests_decided_by_fkey"],
    ];
    for (const [table, row, key] of cases) {
      expect(await insert(table, row), key).toBe(`23503 ${key}`);
    }
  });
});

const STATUSES = ["draft", "scheduled", "active", "pending_closure", "closed", "cancelled"];
const ALLOWED = [
  "draft scheduled", "scheduled active", "active pending_closure", "pending_closure active",
  "pending_closure closed", "draft cancelled", "scheduled cancelled", "active cancelled",
  // Another change to an open job that keeps its status.
  "draft draft", "scheduled scheduled", "active active", "pending_closure pending_closure",
];

/** An UPDATE of one job to the columns given. */
function updateJob(jobId: string, change: Row): Promise<string> {
  const columns = Object.keys(change);
  return outcome(
    `UPDATE operational.jobs SET ${columns.map((c, i) => `${c} = $${i + 2}`).join(", ")} WHERE job_id = $1`,
    [jobId, ...Object.values(change)],
  );
}

describe("the triggers (§3.12)", () => {
  it("allows only the status changes of §4.2, and none of a closed or cancelled job", async () => {
    const w = await world();
    for (const from of STATUSES) {
      for (const to of STATUSES) {
        const jobId = await newJob(w, inStatus(w, from));
        const change = { ...inStatus(w, to), cancellation_reason: to === "cancelled" ? "r" : null };
        expect(await updateJob(jobId, change), `${from} ${to}`).toBe(
          ALLOWED.includes(`${from} ${to}`) ? "accepted" : "42501",
        );
      }
    }
  });

  it("needs a reason to cancel an active job, and no other", async () => {
    const w = await world();
    for (const [from, expected] of [["draft", "accepted"], ["scheduled", "accepted"], ["active", "42501"]] as const) {
      const jobId = await newJob(w, inStatus(w, from));
      expect(await updateJob(jobId, inStatus(w, "cancelled")), from).toBe(expected);
    }
  });

  it("freezes every column of a closed or cancelled job", async () => {
    const w = await world();
    for (const status of ["closed", "cancelled"]) {
      const jobId = await newJob(w, inStatus(w, status));
      for (const change of [{ title: "New" }, { updated_at: new Date() }, { scheduled_date: "2026-04-01" }]) {
        expect(await updateJob(jobId, change), status).toBe("42501");
      }
    }
  });

  it("refuses a change of any column that never changes", async () => {
    const w = await world();
    const jobId = await newJob(w);
    for (const column of ["company_id", "job_id", "client_id", "site_id", "created_by"]) {
      expect(await updateJob(jobId, { [column]: randomUUID() }), column).toBe("42501");
    }
    expect(await updateJob(jobId, { created_at: new Date("2000-01-01") })).toBe("42501");

    await add("job_assignments", assignment(w, jobId));
    await add("rate_requests", rateRequest(w, jobId));
    await add("cancellation_requests", cancellation(w, jobId));
    const uuid = "gen_random_uuid()";
    const later = (column: string) => `${column} + interval '1 second'`;
    const never: [string, Record<string, string>][] = [
      ["job_assignments", { company_id: uuid, assignment_id: uuid, job_id: uuid, worker_id: uuid, assigned_by: uuid, assigned_at: later("assigned_at") }],
      ["rate_requests", { company_id: uuid, request_id: uuid, kind: "'special'", job_id: uuid, worker_id: uuid, amount: "amount + 1", currency: "'EUR'", note: "'x'", requested_by: uuid, requested_at: later("requested_at"), created_at: later("created_at") }],
      ["cancellation_requests", { company_id: uuid, request_id: uuid, job_id: uuid, reason: "'x'", requested_by: uuid, requested_at: later("requested_at"), created_at: later("created_at") }],
    ];
    for (const [table, columns] of never) {
      for (const [column, value] of Object.entries(columns)) {
        expect(
          await outcome(`UPDATE operational.${table} SET ${column} = ${value} WHERE company_id = $1`, [w.companyId]),
          `${table}.${column}`,
        ).toBe("42501");
      }
    }
  });

  it("sets an assignment's removal once", async () => {
    const w = await world();
    await add("job_assignments", assignment(w, await newJob(w)));
    const set = (change: string) =>
      outcome(`UPDATE operational.job_assignments SET ${change} WHERE company_id = $1`, [w.companyId]);
    expect(await set("removed_at = clock_timestamp(), removed_by = assigned_by, items_until = clock_timestamp() + interval '1 hour'")).toBe("accepted");
    expect(await set("removed_at = NULL, removed_by = NULL")).toBe("42501");
    expect(await set("items_until = NULL")).toBe("42501");
    expect(await set("items_until = items_until + interval '1 second'")).toBe("42501");
    expect(await set("removed_at = removed_at + interval '1 second'")).toBe("42501");
    expect(await set("updated_at = clock_timestamp()")).toBe("accepted");
  });

  it("freezes a decided request", async () => {
    const w = await world();
    const jobId = await newJob(w);
    await add("rate_requests", rateRequest(w, jobId));
    await add("cancellation_requests", cancellation(w, jobId));
    for (const table of ["rate_requests", "cancellation_requests"]) {
      const set = (change: string) => outcome(`UPDATE operational.${table} SET ${change} WHERE company_id = $1`, [w.companyId]);
      expect(await set("status = 'declined', decided_at = clock_timestamp(), decided_by = requested_by")).toBe("accepted");
      for (const change of ["status = 'pending', decided_at = NULL, decided_by = NULL", "decision_note = 'x'", "updated_at = clock_timestamp()"]) {
        expect(await set(change), `${table} ${change}`).toBe("42501");
      }
    }
  });

  it("refuses every update of a special rate, and every removal of a row", async () => {
    const w = await world();
    const jobId = await newJob(w);
    await add("job_assignments", assignment(w, jobId));
    await add("job_worker_rates", jobRate(w, jobId));
    await add("rate_requests", rateRequest(w, jobId));
    await add("cancellation_requests", cancellation(w, jobId));
    expect(await outcome("UPDATE operational.job_worker_rates SET rate = rate WHERE company_id = $1", [w.companyId])).toBe("42501");
    for (const table of TABLES) {
      expect(await outcome(`DELETE FROM operational.${table} WHERE company_id = $1`, [w.companyId]), table).toBe("42501");
      expect(await outcome(`TRUNCATE operational.${table} CASCADE`), table).toBe("42501");
    }
  });
});
