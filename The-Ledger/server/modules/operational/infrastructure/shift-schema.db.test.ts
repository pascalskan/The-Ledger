import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestPools, seedCompanies, type TestPools } from "../../../platform/testing/index";

// The catalogue, checks, keys and triggers of part 3.3's tables (§3.8, §3.12, §3.13). Rows are written
// as the owner, whom no grant stops. The grants are in grants.db.test.ts.

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

async function rows<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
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

/** A company with a manager and two workers assigned to one draft job. */
async function world() {
  const [companyId, managerId, workerId, otherId, clientId, siteId, jobId] = Array.from({ length: 7 }, () =>
    randomUUID(),
  ) as [string, string, string, string, string, string, string];
  await seedCompanies(pools.owner, companyId);
  for (const userId of [managerId, workerId, otherId]) {
    await rows("INSERT INTO identity.users (company_id, user_id, display_name) VALUES ($1, $2, 'Ada')", [companyId, userId]);
  }
  await add("clients", { company_id: companyId, client_id: clientId, name: "A", created_by: managerId });
  await add("sites", {
    company_id: companyId, site_id: siteId, client_id: clientId, name: "D", address_street: "S", address_city: "C",
    address_postcode: "P", address_country: "GB", site_type: "other", created_by: managerId,
  });
  await add("jobs", {
    company_id: companyId, job_id: jobId, client_id: clientId, site_id: siteId, title: "Clean",
    assigned_pm_id: managerId, scheduled_date: "2026-03-01", created_by: managerId,
  });
  const assignments: Record<string, string> = {};
  for (const userId of [workerId, otherId]) {
    await add("worker_profiles", { company_id: companyId, user_id: userId, classification: "employee", created_by: managerId });
    assignments[userId] = randomUUID();
    await add("job_assignments", {
      company_id: companyId, assignment_id: assignments[userId], job_id: jobId, worker_id: userId, assigned_by: managerId,
    });
  }
  return { companyId, managerId, workerId, otherId, jobId, assignments };
}

type World = Awaited<ReturnType<typeof world>>;

async function key(w: World, shiftId: string = randomUUID()): Promise<string> {
  await add("shift_keys", { company_id: w.companyId, shift_id: shiftId });
  return shiftId;
}

const START = new Date("2026-03-02T08:00:00Z");
const END = new Date("2026-03-02T16:00:00Z");

const common = (w: World, shiftId: string): Row => ({
  company_id: w.companyId,
  shift_id: shiftId,
  assignment_id: w.assignments[w.workerId],
  job_id: w.jobId,
  worker_id: w.workerId,
  started_at: START,
  ended_at: END,
  break_minutes: 30,
  offline_queued: false,
  recorded_by: w.workerId,
});

const shift = (w: World, shiftId: string, change: Row = {}): Row => ({
  ...common(w, shiftId),
  status: "ended",
  end_received_at: END,
  ...change,
});

const open = (w: World, shiftId: string, change: Row = {}): Row =>
  shift(w, shiftId, { status: "in_progress", ended_at: null, end_received_at: null, break_minutes: 0, ...change });

const held = (w: World, shiftId: string, change: Row = {}): Row => ({ ...common(w, shiftId), received_at: END, ...change });

const decided = (w: World, status: string): Row => ({
  status,
  decided_by: w.managerId,
  decided_at: new Date(),
  decision_reason: "Checked",
});

async function update(table: string, shiftId: string, change: Row): Promise<string> {
  const columns = Object.keys(change);
  return outcome(
    `UPDATE operational.${table} SET ${columns.map((c, i) => `${c} = $${i + 2}`).join(", ")} WHERE shift_id = $1`,
    [shiftId, ...Object.values(change)],
  );
}

/** The shift of a held record and the decision on it, in one transaction, as an acceptance writes them. */
async function decideWithShift(w: World, row: Row, status: string): Promise<string> {
  const columns = Object.keys(row);
  const change = decided(w, status);
  const changed = Object.keys(change);
  try {
    await pools.owner.withClient(async (client) => {
      await client.query("BEGIN");
      try {
        await client.query(
          `INSERT INTO operational.shifts (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
          Object.values(row),
        );
        await client.query(
          `UPDATE operational.held_shifts SET ${changed.map((c, i) => `${c} = $${i + 2}`).join(", ")} WHERE shift_id = $1`,
          [row.shift_id, ...Object.values(change)],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    });
    return "accepted";
  } catch (error) {
    return String((error as { code?: string }).code);
  }
}

async function close(w: World): Promise<void> {
  for (const change of [
    "status = 'scheduled'",
    "status = 'active'",
    "status = 'cancelled', cancellation_reason = 'No', cancelled_at = now(), cancelled_by = assigned_pm_id",
  ]) {
    await rows(`UPDATE operational.jobs SET ${change} WHERE job_id = $1`, [w.jobId]);
  }
}

const TABLES = ["held_shifts", "shift_keys", "shifts"];
const PART_3_3 = `(${TABLES.map((name) => `'operational.${name}'::regclass`).join(",")})`;

describe("the catalogue of part 3.3", () => {
  it("has the specified indexes, partial ones with their predicate", async () => {
    const actual = await lines(
      `SELECT c.relname || CASE WHEN i.indisunique THEN ' unique ' ELSE ' ' END
              || regexp_replace(pg_get_indexdef(i.indexrelid), '^.* USING btree ', '') AS line
         FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
        WHERE i.indrelid IN ${PART_3_3} ORDER BY c.relname COLLATE "C"`,
    );
    const byHand = "WHERE (recorded_by <> worker_id)";
    expect(actual).toEqual([
      "held_shifts_company_id_job_id_received_at_idx (company_id, job_id, received_at, shift_id)",
      "held_shifts_company_id_received_at_shift_id_idx (company_id, received_at, shift_id)",
      `held_shifts_company_id_recorded_by_received_at_idx (company_id, recorded_by, received_at) ${byHand}`,
      "held_shifts_company_id_worker_id_received_at_idx (company_id, worker_id, received_at)",
      "held_shifts_company_id_worker_id_started_at_idx (company_id, worker_id, started_at, shift_id)",
      "held_shifts_pkey unique (company_id, shift_id)",
      "held_shifts_queue_idx (company_id, received_at, shift_id) WHERE (status = 'held'::text)",
      "shift_keys_pkey unique (company_id, shift_id)",
      "shifts_company_id_job_id_started_at_idx (company_id, job_id, started_at, shift_id)",
      `shifts_company_id_recorded_by_start_received_at_idx (company_id, recorded_by, start_received_at) ${byHand}`,
      "shifts_company_id_worker_id_start_received_at_idx (company_id, worker_id, start_received_at)",
      "shifts_company_id_worker_id_started_at_idx (company_id, worker_id, started_at, shift_id)",
      "shifts_one_open_key unique (company_id, worker_id) WHERE (status = 'in_progress'::text)",
      "shifts_pkey unique (company_id, shift_id)",
      "shifts_shift_id_job_id_worker_id_key unique (company_id, shift_id, job_id, worker_id)",
    ]);
  });

  it("has the specified columns, types, nullability and defaults", async () => {
    const actual = await lines(
      `SELECT c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
              || CASE WHEN a.attnotnull THEN ' not null' ELSE ' null' END
              || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '') AS line
         FROM pg_attribute a
         JOIN pg_class c ON c.oid = a.attrelid
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE c.oid IN ${PART_3_3} AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY c.relname COLLATE "C", a.attnum`,
    );
    const time = "timestamp with time zone";
    const uuid = (name: string) => `${name} uuid not null`;
    const nullable = (name: string, type = "text") => `${name} ${type} null`;
    const stamped = (name: string) => `${name} ${time} not null default clock_timestamp()`;
    const hours = [uuid("shift_id"), uuid("company_id"), uuid("assignment_id"), uuid("job_id"), uuid("worker_id")];
    const broken = "break_minutes integer not null default 0";
    const queued = "offline_queued boolean not null";
    const expected: Record<string, string[]> = {
      held_shifts: [
        ...hours, `started_at ${time} not null`, `ended_at ${time} not null`, broken, nullable("notes"),
        nullable("device_id"), queued, stamped("received_at"), uuid("recorded_by"), nullable("entry_reason"),
        "status text not null default 'held'::text", nullable("decided_by", "uuid"), nullable("decided_at", time),
        nullable("decision_reason"), stamped("created_at"), stamped("updated_at"),
      ],
      shift_keys: [uuid("company_id"), uuid("shift_id")],
      shifts: [
        ...hours, "status text not null", `started_at ${time} not null`, nullable("ended_at", time), broken,
        nullable("notes"), nullable("device_id"), queued, stamped("start_received_at"),
        nullable("end_received_at", time), "pm_closed boolean not null default false", nullable("pm_closed_by", "uuid"),
        nullable("pm_close_reason"), uuid("recorded_by"), stamped("created_at"), stamped("updated_at"),
      ],
    };
    expect(actual).toEqual(Object.entries(expected).flatMap(([table, list]) => list.map((c) => `${table}.${c}`)));
  });

  it("has the specified primary, unique and foreign keys, each holding company_id", async () => {
    const actual = await lines(
      `SELECT c.relname || ' ' || k.conname || ' ' || pg_get_constraintdef(k.oid) AS line
         FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
        WHERE c.oid IN ${PART_3_3} AND k.contype IN ('p','u','f')
        ORDER BY c.relname COLLATE "C", k.conname COLLATE "C"`,
    );
    const companyKey = "company_id_fkey FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT";
    const userKey = (column: string) =>
      `${column}_fkey FOREIGN KEY (company_id, ${column}) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT`;
    const assignmentKey =
      "assignment_id_fkey FOREIGN KEY (company_id, assignment_id, job_id, worker_id) REFERENCES operational.job_assignments(company_id, assignment_id, job_id, worker_id) ON DELETE RESTRICT";
    const shiftKey =
      "shift_id_fkey FOREIGN KEY (company_id, shift_id) REFERENCES operational.shift_keys(company_id, shift_id) ON DELETE RESTRICT";
    const primary = "pkey PRIMARY KEY (company_id, shift_id)";
    const expected: Record<string, string[]> = {
      held_shifts: [assignmentKey, companyKey, userKey("decided_by"), primary, userKey("recorded_by"), shiftKey],
      shift_keys: [companyKey, primary],
      shifts: [
        assignmentKey, companyKey, primary, userKey("pm_closed_by"), userKey("recorded_by"), shiftKey,
        "shift_id_job_id_worker_id_key UNIQUE (company_id, shift_id, job_id, worker_id)",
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
    await add("shifts", shift(w, await key(w), {
      break_minutes: 479, notes: `a\n${long(1998)}`, device_id: long(100),
      pm_closed: true, pm_closed_by: w.managerId, pm_close_reason: long(1000),
    }));
    await add("shifts", open(w, await key(w)));
  });

  it("refuses each bad value by name", async () => {
    const w = await world();
    const bad: [string, Row][] = [
      ["status", { status: "done" }],
      ["ended", { status: "in_progress" }],
      ["ended", { ended_at: null }],
      ["ended", { end_received_at: null }],
      ["ended", { status: "in_progress", ended_at: null }],
      ["pm_closed", { pm_closed: true, pm_closed_by: w.workerId, pm_close_reason: "x" }],
      ["interval", { ended_at: START, break_minutes: 0 }],
      ["break", { break_minutes: -1 }],
      ["break", { break_minutes: 480 }],
      ["break", { break_minutes: 2147483647 }],
      ["notes", { notes: long(2001) }],
      ["notes", { notes: "" }],
      ["device_id", { device_id: long(101) }],
      ["pm_closed", { pm_closed: true }],
      ["pm_closed", { pm_close_reason: "x" }],
      ["pm_closed", { pm_closed: true, pm_closed_by: w.managerId, pm_close_reason: long(1001) }],
    ];
    for (const [check, change] of bad) {
      expect(await insert("shifts", shift(w, await key(w), change)), JSON.stringify(change)).toBe(
        `23514 shifts_${check}_check`,
      );
    }
  });

  it("requires a key, an assignment of that job and worker, and one open shift for a worker", async () => {
    const w = await world();
    expect(await insert("shifts", shift(w, randomUUID()))).toBe("23503 shifts_shift_id_fkey");
    expect(await insert("shifts", shift(w, await key(w), { worker_id: w.otherId }))).toBe(
      "23503 shifts_assignment_id_fkey",
    );
    await add("shifts", open(w, await key(w)));
    expect(await insert("shifts", open(w, await key(w)))).toBe("23505 shifts_one_open_key");
    const b = await world();
    expect(await insert("shifts", shift(w, await key(w), { recorded_by: b.managerId }))).toBe(
      "23503 shifts_recorded_by_fkey",
    );
  });
});

describe("the triggers of shifts", () => {
  it("ends an open shift once and then lets nothing change", async () => {
    const w = await world();
    const shiftId = await key(w);
    await add("shifts", open(w, shiftId));
    for (const column of ["job_id", "worker_id", "assignment_id", "shift_id"]) {
      expect(await update("shifts", shiftId, { [column]: randomUUID() }), column).toBe("42501");
    }
    expect(await update("shifts", shiftId, { started_at: END })).toBe("42501");
    expect(await update("shifts", shiftId, { start_received_at: END })).toBe("42501");
    expect(await update("shifts", shiftId, { recorded_by: w.managerId })).toBe("42501");
    expect(await update("shifts", shiftId, { status: "ended", ended_at: END, end_received_at: END })).toBe("accepted");
    expect(await update("shifts", shiftId, { notes: "late" })).toBe("42501");
    expect(await outcome("DELETE FROM operational.shifts WHERE shift_id = $1", [shiftId])).toBe("42501");
    expect(await outcome("TRUNCATE operational.shifts CASCADE")).toBe("42501");
  });

  it("adds no shift to a finished job without its held record", async () => {
    const w = await world();
    await close(w);
    expect(await insert("shifts", shift(w, await key(w)))).toBe("42501");
  });

  it("holds hours for a finished job only, under an id that names no shift", async () => {
    const w = await world();
    const early = await key(w);
    expect(await insert("held_shifts", held(w, early))).toBe("42501");
    await add("shifts", shift(w, early));
    await close(w);
    expect(await insert("held_shifts", held(w, early))).toBe("42501");
    await add("held_shifts", held(w, await key(w)));
  });

  it("adds the shift of a held record only as that record, with its receipt time", async () => {
    const w = await world();
    await close(w);
    const shiftId = await key(w);
    await add("held_shifts", held(w, shiftId, { notes: "Done" }));
    const same = shift(w, shiftId, { notes: "Done", start_received_at: new Date("2000-01-01") });
    const differences: Row[] = [
      { assignment_id: w.assignments[w.otherId], worker_id: w.otherId },
      { started_at: new Date(START.getTime() + 1) },
      { ended_at: new Date(END.getTime() + 1) },
      { break_minutes: 31 },
      { notes: null },
      { notes: "Other" },
      { recorded_by: w.managerId },
      { device_id: "phone" },
      { offline_queued: true },
      { end_received_at: new Date(END.getTime() + 1) },
      { pm_closed: true, pm_closed_by: w.managerId, pm_close_reason: "x" },
    ];
    for (const change of differences) {
      expect(await insert("shifts", { ...same, ...change }), JSON.stringify(change)).toBe("42501");
    }
    // Alone it is refused at commit, its record being still held.
    expect(await insert("shifts", same)).toBe("42501");
    expect(await decideWithShift(w, same, "accepted")).toBe("accepted");
    const [times] = await rows<{ same: boolean }>(
      `SELECT s.start_received_at = h.received_at AS same FROM operational.shifts s
         JOIN operational.held_shifts h USING (company_id, shift_id) WHERE s.shift_id = $1`,
      [shiftId],
    );
    expect(times!.same).toBe(true);
  });

  it("takes the shift of a hand entry only on its job, closed by who typed it, for their reason", async () => {
    const w = await world();
    await close(w);
    const shiftId = await key(w);
    await add("held_shifts", held(w, shiftId, { recorded_by: w.managerId, entry_reason: "Typed" }));
    const same = shift(w, shiftId, {
      recorded_by: w.managerId,
      pm_closed: true,
      pm_closed_by: w.managerId,
      pm_close_reason: "Typed",
    });
    for (const change of [{ job_id: randomUUID() }, { pm_closed_by: w.otherId }, { pm_close_reason: "Other" }]) {
      expect(await decideWithShift(w, { ...same, ...change }, "accepted"), JSON.stringify(change)).toBe("42501");
    }
    expect(await decideWithShift(w, same, "accepted")).toBe("accepted");
  });

  it("agrees a decision with the shifts, and freezes it", async () => {
    const w = await world();
    await close(w);
    const [first, second] = [await key(w), await key(w)];
    await add("held_shifts", held(w, first));
    await add("held_shifts", held(w, second));
    expect(await update("held_shifts", first, { notes: "x" })).toBe("42501");
    expect(await update("held_shifts", first, decided(w, "accepted"))).toBe("42501");
    expect(await update("held_shifts", first, { ...decided(w, "declined"), decided_by: w.workerId })).toBe(
      "23514 held_shifts_decision_check",
    );
    expect(await decideWithShift(w, shift(w, first), "declined")).toBe("42501");
    expect(await decideWithShift(w, shift(w, first), "accepted")).toBe("accepted");
    expect(await update("held_shifts", first, { decision_reason: "Again" })).toBe("42501");
    expect(await update("held_shifts", second, decided(w, "declined"))).toBe("accepted");
    // A declined record gives no shift.
    expect(await insert("shifts", shift(w, second))).toBe("42501");
  });

  it("checks a held record's own columns", async () => {
    const w = await world();
    await close(w);
    const bad: [string, Row][] = [
      ["interval", { ended_at: START, break_minutes: 0 }],
      ["break", { break_minutes: 480 }],
      ["notes", { notes: "" }],
      ["device_id", { device_id: "" }],
      ["entry_reason", { entry_reason: "Typed" }],
      ["entry_reason", { recorded_by: w.managerId }],
      ["entry_reason", { recorded_by: w.managerId, entry_reason: "a".repeat(1001) }],
      ["status", { status: "paid", decided_by: w.managerId, decided_at: new Date(), decision_reason: "x" }],
      ["decision", { status: "declined" }],
      ["decision", { status: "declined", decided_by: w.managerId, decided_at: new Date() }],
      ["decision", { decision_reason: "x" }],
    ];
    for (const [check, change] of bad) {
      expect(await insert("held_shifts", held(w, await key(w), change)), JSON.stringify(change)).toBe(
        `23514 held_shifts_${check}_check`,
      );
    }
    await add("held_shifts", held(w, await key(w), { recorded_by: w.managerId, entry_reason: "Typed" }));
  });

  it("never changes or deletes a key or a held record", async () => {
    const w = await world();
    const shiftId = await key(w);
    expect(await update("shift_keys", shiftId, { shift_id: randomUUID() })).toBe("42501");
    for (const table of TABLES) {
      expect(await outcome(`TRUNCATE operational.${table} CASCADE`), table).toBe("42501");
    }
    expect(await outcome("DELETE FROM operational.shift_keys WHERE shift_id = $1", [shiftId])).toBe("42501");
  });
});
