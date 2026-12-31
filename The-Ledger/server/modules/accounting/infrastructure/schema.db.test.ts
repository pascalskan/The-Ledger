import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestPools, seedCompanies, type TestPools } from "../../../platform/testing/index";

// The accounting tables, their grants, checks and triggers (Phase 6 spec §3.2 to §3.5), asked of the
// database itself. Each write of §4.3 is made as the role that makes it, and each forbidden one is tried.
// The financial rows the keys point at are made with triggers off: their own rules are not under test.

let pools: TestPools;
let company: Company;
beforeAll(async () => {
  pools = createTestPools();
  company = await seedCompany();
});
afterAll(async () => {
  await pools.end();
});

type Row = Record<string, unknown>;
type Role = "app" | "worker" | "owner";

async function rows<T = Row>(text: string, values: unknown[] = [], role: Role = "owner"): Promise<T[]> {
  return pools[role].withClient(async (client) => (await client.query(text, values)).rows as T[]);
}

/** "accepted", or the SQLSTATE and the constraint that refused. */
async function attempt(text: string, values: unknown[] = [], role: Role = "owner"): Promise<string> {
  try {
    await rows(text, values, role);
    return "accepted";
  } catch (error) {
    const found = ((error as { cause?: unknown }).cause ?? error) as { code?: string; constraint?: string };
    return found.constraint === undefined ? String(found.code) : `${found.code} ${found.constraint}`;
  }
}
const ok = async (text: string, values: unknown[], role: Role) =>
  expect(await attempt(text, values, role), `${role}: ${text}`).toBe("accepted");
const refused = (trigger: string) => `42501 ${trigger}`;
const EVIDENCE = refused("sync_records_held_needs_evidence");
const FIXED = refused("sync_records_fixed");
const FROZEN = refused("sync_attempts_frozen");

interface Company {
  readonly id: string;
  readonly userId: string;
  readonly jobId: string;
}

async function seeded(text: string, values: unknown[]): Promise<void> {
  await pools.owner.inTransaction(async (client) => {
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(text, values);
  });
}

async function seedCompany(): Promise<Company> {
  const [id, userId, jobId] = [randomUUID(), randomUUID(), randomUUID()];
  await seedCompanies(pools.owner, id);
  await rows("INSERT INTO identity.users (company_id, user_id, display_name) VALUES ($1, $2, 'Ada')", [id, userId]);
  await seeded(
    `INSERT INTO operational.jobs (company_id, job_id, client_id, site_id, title, assigned_pm_id, scheduled_date, created_by)
     VALUES ($1, $2, $3, $4, 'Clean', $5, '2026-03-01', $5)`,
    [id, jobId, randomUUID(), randomUUID(), userId],
  );
  return { id, userId, jobId };
}

async function seedExpense(of: Company): Promise<string> {
  const recordId = randomUUID();
  await seeded(
    `INSERT INTO financial.records (company_id, record_id, record_type, job_id, submission_id, line_no, worker_id,
       submitted_by, is_direct, amount, currency, approved_by, approved_at)
     VALUES ($1, $2, 'expense_entry', $3, $4, 0, $5, $5, false, 12, 'GBP', $5, '2026-03-02T10:00:00Z')`,
    [of.id, recordId, of.jobId, randomUUID(), of.userId],
  );
  return recordId;
}

interface Row6 {
  readonly syncId: string;
  readonly recordId: string;
}

/** A waiting row, made by the worker as the sweep does. */
async function waiting(provider = "simulated"): Promise<Row6> {
  const [syncId, recordId] = [randomUUID(), await seedExpense(company)];
  await ok(
    `INSERT INTO accounting.sync_records (sync_id, company_id, record_id, job_id, approved_on, reference, provider,
       current_sequence, current_amount, currency, current_voided, current_entry_date, current_category)
     VALUES ($1, $2, $3, $4, '2026-03-02', 'ledger:' || $3::uuid::text, $5, 0, 12.00, 'GBP', false, '2026-03-02', 'travel')`,
    [syncId, company.id, recordId, company.jobId, provider],
    "worker",
  );
  return { syncId, recordId };
}

const PRIOR = `SELECT jsonb_build_object('held_state', r.held_state, 'held_amount', r.held_amount::text,
  'held_entry_date', r.held_entry_date, 'held_category', r.held_category, 'held_sequence', r.held_sequence,
  'held_attempt_id', r.held_attempt_id, 'external_id', r.external_id, 'confirmed_how', r.confirmed_how,
  'confirmed_by', r.confirmed_by, 'confirmed_at', r.confirmed_at)
  FROM accounting.sync_records AS r WHERE r.sync_id = $3`;

/** The claim: the attempt is inserted, the row becomes `syncing`; then step 2 sets `called_at`. */
async function claim(row: Row6, operation = "create", amount = "12.00"): Promise<string> {
  const attemptId = randomUUID();
  await ok(
    `INSERT INTO accounting.sync_attempts (attempt_id, company_id, sync_id, attempt_no, provider, reference,
       operation, send_key, amount, currency, entry_date, category, job_id, sequence, follows_correction,
       simulated, prior)
     SELECT $1, $2, $3, coalesce((SELECT max(attempt_no) FROM accounting.sync_attempts WHERE sync_id = $3), 0) + 1,
            s.provider, s.reference, $4, $5, $6, 'GBP', '2026-03-02', 'travel', s.job_id, 0, false,
            s.provider = 'simulated', (${PRIOR})
       FROM accounting.sync_records AS s WHERE s.sync_id = $3`,
    [attemptId, company.id, row.syncId, operation, randomUUID(), amount],
    "worker",
  );
  await ok(
    `UPDATE accounting.sync_records SET status = 'syncing', attempt_id = $2, leased_until = now() + interval '2 minutes'
      WHERE sync_id = $1`,
    [row.syncId, attemptId],
    "worker",
  );
  await ok("UPDATE accounting.sync_attempts SET called_at = now() WHERE attempt_id = $1", [attemptId], "worker");
  return attemptId;
}

const finish = (attemptId: string, outcome: string, externalId: string | null = null) =>
  ok(
    "UPDATE accounting.sync_attempts SET outcome = $2, external_id = $3, finished_at = now() WHERE attempt_id = $1",
    [attemptId, outcome, externalId],
    "worker",
  );

/** `held_*` of an accepted attempt, with the status in the same statement. */
const holdAccepted = (row: Row6, attemptId: string, change = "", status = "synced"): [string, string[]] => [
    `UPDATE accounting.sync_records SET status = '${status}', held_state = CASE a.operation WHEN 'void' THEN 'removed' ELSE 'present' END,
       held_amount = CASE a.operation WHEN 'void' THEN 0 ELSE a.amount END, held_entry_date = a.entry_date,
       held_category = a.category, held_sequence = a.sequence, held_attempt_id = a.attempt_id,
       external_id = coalesce(a.external_id, a.late_external_id,
         CASE WHEN a.operation <> 'create' THEN sync_records.external_id END),
       confirmed_how = 'provider', confirmed_by = NULL, confirmed_at = now(), leased_until = NULL${change}
      FROM accounting.sync_attempts AS a
     WHERE sync_records.sync_id = $1 AND a.attempt_id = $2`,
  [row.syncId, attemptId],
];

async function sent(externalId: string | null = "X1"): Promise<Row6 & { attemptId: string }> {
  const row = await waiting();
  const attemptId = await claim(row);
  await finish(attemptId, "accepted", externalId);
  await ok(...holdAccepted(row, attemptId), "worker");
  return { ...row, attemptId };
}

/** An unknown send: the row is unsettled. */
async function unsettled(from?: Row6, operation = "create", amount = "12.00") {
  const row = from ?? (await waiting());
  const attemptId = await claim(row, operation, amount);
  await finish(attemptId, "unknown");
  await ok(
    "UPDATE accounting.sync_records SET status = 'needs_attention', failure_code = 'outcome_unknown' WHERE sync_id = $1",
    [row.syncId],
    "worker",
  );
  return { ...row, attemptId };
}

const settle = (attemptId: string, answer: string) =>
  ok(
    "UPDATE accounting.sync_attempts SET settled_as = $2, settled_by = $3, settled_at = now() WHERE attempt_id = $1",
    [attemptId, answer, company.userId],
    "app",
  );

const byHand = () =>
  `confirmed_how = 'by_hand', confirmed_by = '${company.userId}', confirmed_at = now(), needs_check = false`;
const set = (row: Row6, assignments: string, role: Role) =>
  attempt(`UPDATE accounting.sync_records SET ${assignments} WHERE sync_id = $1`, [row.syncId], role);
const NOTHING = `held_state = 'nothing', held_amount = NULL, held_entry_date = NULL, held_category = NULL,
  held_sequence = NULL, held_attempt_id = NULL, external_id = NULL`;
const PRESENT = `held_state = 'present', held_amount = 12.00, held_entry_date = '2026-03-02', held_category = 'travel',
  held_sequence = 0`;
const stored = async (row: Row6) =>
  (await rows("SELECT * FROM accounting.sync_records WHERE sync_id = $1", [row.syncId]))[0]!;

describe("the worker records outcomes", () => {
  it("accepts a create, an update without an id and a void", async () => {
    const row = await sent("X1");
    expect(await stored(row)).toMatchObject({ held_state: "present", external_id: "X1", confirmed_how: "provider" });
    const update = await claim(row, "update", "13.00");
    await finish(update, "accepted");
    await ok(...holdAccepted(row, update), "worker");
    expect(await stored(row)).toMatchObject({ held_amount: "13.00", external_id: "X1" });
    const voided = await claim(row, "void", "13.00");
    await finish(voided, "accepted");
    await ok(...holdAccepted(row, voided), "worker");
    expect(await stored(row)).toMatchObject({ held_state: "removed", held_amount: "0.00" });
  });

  it("records a late accepted answer to an unsettled send", async () => {
    const row = await unsettled();
    await ok(
      "UPDATE accounting.sync_attempts SET late_outcome = 'accepted', late_external_id = 'L1', late_at = now() WHERE attempt_id = $1",
      [row.attemptId],
      "worker",
    );
    await ok(...holdAccepted(row, row.attemptId, ", failure_code = NULL"), "worker");
    expect(await stored(row)).toMatchObject({ external_id: "L1", held_state: "present" });
  });

  it("flags a row, leaving what is held", async () => {
    const row = await sent();
    await ok(
      "UPDATE accounting.sync_records SET status = 'needs_attention', needs_check = true, check_attempt_id = $2, failure_code = 'late_answer' WHERE sync_id = $1",
      [row.syncId, row.attemptId],
      "worker",
    );
  });

  it("cannot say a send not yet answered was accepted", async () => {
    const row = await waiting();
    const open = await claim(row);
    const holding = `status = 'synced', ${PRESENT}, held_attempt_id = '${open}', confirmed_how = 'provider', confirmed_at = now()`;
    expect(await set(row, holding, "worker")).toBe(EVIDENCE);
    await finish(open, "refused");
    expect(await set(row, holding, "worker")).toBe(EVIDENCE);
  });
});

describe("evidence", () => {
  it("is of this row, with its values and id", async () => {
    const other = await sent();
    const row = await waiting();
    const open = await claim(row);
    await finish(open, "accepted", "X1");
    const base = `status = 'synced', ${PRESENT}, held_attempt_id = '${open}', external_id = 'X1', confirmed_how = 'provider', confirmed_at = now()`;
    const wrong = [
      base.replace("held_amount = 12.00", "held_amount = 12.01"),
      base.replace("held_category = 'travel'", "held_category = 'other'"),
      base.replace("external_id = 'X1'", "external_id = 'X2'"),
      base.replace("held_state = 'present'", "held_state = 'removed'").replace("held_amount = 12.00", "held_amount = 0"),
      base.replace(open, other.attemptId),
    ];
    for (const assignments of wrong) expect(await set(row, assignments, "worker"), assignments).toBe(EVIDENCE);
    expect(await set(row, base, "worker")).toBe("accepted");
  });

  it("is not a person's for the worker, and is for the app", async () => {
    const row = await sent();
    for (const assignments of [
      `${byHand()}`,
      `status = 'pending', ${NOTHING}, ${byHand()}`,
      "external_id = 'forged'",
      "held_amount = 99",
    ]) {
      expect(await set(row, assignments, "worker"), assignments).toBe(EVIDENCE);
    }
    expect(await set(row, "external_id = 'forged'", "app")).toBe(EVIDENCE);
    expect(await set(row, "held_amount = 99", "app")).toBe(EVIDENCE);
    expect(await set(row, "held_amount = 99, confirmed_at = now()", "app")).toBe(EVIDENCE);
    expect(await set(row, `held_amount = 99, ${byHand()}`, "app")).toBe("accepted");
  });

  it("is not given by a new time of confirmation alone", async () => {
    const row = await sent();
    expect(await set(row, "confirmed_at = now() + interval '1 day'", "worker")).toBe(EVIDENCE);
  });

  it("is needed by a new row", async () => {
    const recordId = await seedExpense(company);
    expect(
      await attempt(
        `INSERT INTO accounting.sync_records (sync_id, company_id, record_id, job_id, approved_on, reference, provider,
           current_sequence, current_amount, currency, current_voided, current_entry_date, current_category, held_state,
           held_amount, held_entry_date, held_category, held_sequence, confirmed_how, confirmed_at)
         VALUES ($1, $2, $3, $4, '2026-03-02', 'ledger:' || $3::uuid::text, 'simulated', 0, 1, 'GBP', false,
           '2026-03-02', 'travel', 'present', 1, '2026-03-02', 'travel', 0, 'provider', now())`,
        [randomUUID(), company.id, recordId, company.jobId],
        "worker",
      ),
    ).toBe(EVIDENCE);
  });
});

describe("a person answers", () => {
  it("attempt: by hand, then the status", async () => {
    const row = await unsettled();
    await settle(row.attemptId, "attempt");
    expect(await set(row, `status = 'synced', failure_code = NULL, ${PRESENT}, held_attempt_id = '${row.attemptId}', ${byHand()}`, "app")).toBe("accepted");
  });

  it("current and nothing, on a sent row", async () => {
    const row = await sent();
    expect(await set(row, `held_amount = 14, held_sequence = 1, ${byHand()}`, "app")).toBe("accepted");
    // Holding nothing and `synced` cannot be written apart: the status goes in the same statement.
    expect(await set(row, `${NOTHING}, ${byHand()}`, "app")).toBe("23514 sync_records_status_check");
    expect(await set(row, `status = 'pending', ${NOTHING}, ${byHand()}`, "app")).toBe("accepted");
    expect(await set(row, "provider = 'xero'", "app")).toBe("accepted");
  });

  it("unchanged: restores what the send found, confirmed by the provider, and its provider", async () => {
    const first = await sent("X1");
    // A second send without an id: what it left can be restored only as the `prior` of the third.
    const second = await claim(first, "update", "12.00");
    await finish(second, "accepted");
    await ok(...holdAccepted(first, second), "worker");
    const row = await unsettled(first, "update", "13.00");
    await settle(row.attemptId, "unchanged");
    const before = (await rows<{ prior: Row }>("SELECT prior FROM accounting.sync_attempts WHERE attempt_id = $1", [row.attemptId]))[0]!.prior;
    expect(before).toMatchObject({ held_state: "present", confirmed_how: "provider", external_id: "X1" });
    // Something else is held in between, so that restoring is a change.
    expect(await set(row, `status = 'synced', failure_code = NULL, held_amount = 15, external_id = 'T', ${byHand()}`, "app")).toBe("accepted");
    const restore = `UPDATE accounting.sync_records AS s SET held_state = a.prior->>'held_state',
        held_amount = (a.prior->>'held_amount')::numeric, held_entry_date = (a.prior->>'held_entry_date')::date,
        held_category = a.prior->>'held_category', held_sequence = (a.prior->>'held_sequence')::int,
        held_attempt_id = (a.prior->>'held_attempt_id')::uuid, external_id = a.prior->>'external_id',
        confirmed_how = a.prior->>'confirmed_how', confirmed_by = (a.prior->>'confirmed_by')::uuid,
        confirmed_at = (a.prior->>'confirmed_at')::timestamptz
      FROM accounting.sync_attempts AS a WHERE s.sync_id = $1 AND a.attempt_id = $2`;
    expect(await attempt(restore, [row.syncId, row.attemptId], "worker")).toBe(EVIDENCE);
    // (a) fails too: the accepted send has no id and the row's is another.
    await ok(restore, [row.syncId, row.attemptId], "app");
    expect(await stored(row)).toMatchObject({ held_amount: "12.00", confirmed_how: "provider", confirmed_by: null });
  });

  it("a restore is exactly the prior: not one value off", async () => {
    const row = await unsettled();
    // The only prior held nothing, so a provider's confirmation of anything is neither it nor evidence.
    expect(await set(row, `${PRESENT}, confirmed_how = 'provider', confirmed_at = now(), status = 'synced'`, "app")).toBe(EVIDENCE);
  });

  it("puts a row back on an attempt's provider, which the worker may not", async () => {
    const row = await unsettled();
    await settle(row.attemptId, "nothing");
    expect(await set(row, "status = 'pending', failure_code = NULL", "app")).toBe("accepted");
    expect(await set(row, "provider = 'xero'", "worker")).toBe("accepted");
    expect(await set(row, `status = 'synced', ${PRESENT}, held_attempt_id = '${row.attemptId}', ${byHand()}`, "app")).toBe("accepted");
    expect(await set(row, "provider = 'simulated'", "worker")).toBe(FIXED);
    expect(await set(row, "provider = 'zoho'", "app")).toBe(FIXED);
    expect(await set(row, "provider = 'simulated'", "app")).toBe("accepted");
  });
});

describe("sync_records_fixed", () => {
  it("keeps record and reference", async () => {
    const row = await waiting();
    expect(await set(row, "record_id = gen_random_uuid(), reference = 'x'", "owner")).toBe(FIXED);
    expect(await set(row, "reference = 'ledger:x'", "owner")).toBe(FIXED);
  });

  it("moves only a row holding nothing, not syncing, not unsettled, not flagged", async () => {
    const free = await waiting();
    expect(await set(free, "provider = 'xero'", "worker")).toBe("accepted");
    expect(await set(free, "provider = 'simulated'", "app")).toBe("accepted");
    const held = await sent();
    const syncing = await waiting();
    await claim(syncing);
    const open = await unsettled();
    const flagged = await waiting();
    await ok("UPDATE accounting.sync_records SET status = 'needs_attention', needs_check = true WHERE sync_id = $1", [flagged.syncId], "worker");
    for (const role of ["worker", "app"] as const) {
      for (const row of [held, syncing, open, flagged]) expect(await set(row, "provider = 'xero'", role), role).toBe(FIXED);
    }
  });
});

describe("sync_records_fixed judges the row as it was", () => {
  it("is not freed by clearing the flag or the attempt in the same statement", async () => {
    const flagged = await waiting();
    await ok("UPDATE accounting.sync_records SET status = 'needs_attention', needs_check = true WHERE sync_id = $1", [flagged.syncId], "worker");
    expect(await set(flagged, "needs_check = false, status = 'pending', provider = 'xero'", "worker")).toBe(FIXED);
    const open = await unsettled();
    expect(await set(open, "attempt_id = NULL, status = 'pending', provider = 'xero'", "worker")).toBe(FIXED);
  });

  it("lets a person's answer `nothing` move the row afterwards", async () => {
    const row = await unsettled();
    await settle(row.attemptId, "nothing");
    expect(await set(row, "status = 'pending', failure_code = NULL", "app")).toBe("accepted");
    expect(await set(row, "provider = 'xero'", "app")).toBe("accepted");
  });
});

const update = (attemptId: string, assignments: string, role: Role = "worker") =>
  attempt(`UPDATE accounting.sync_attempts SET ${assignments} WHERE attempt_id = $1`, [attemptId], role);
const flag = (row: Row6, attemptId: string) =>
  ok(
    `UPDATE accounting.sync_records SET status = 'needs_attention', needs_check = true, check_attempt_id = $2,
       failure_code = 'late_answer', send_request_id = NULL, next_attempt_at = NULL WHERE sync_id = $1`,
    [row.syncId, attemptId],
    "worker",
  );
const heldFrom = (attemptId: string) =>
  `held_state = 'present', held_amount = 12.00, held_entry_date = '2026-03-02', held_category = 'travel',
   held_sequence = 0, held_attempt_id = '${attemptId}', external_id = 'X1', confirmed_how = 'provider',
   confirmed_by = NULL, confirmed_at = now()`;

describe("what the rules refuse", () => {
  it("moving an unsettled row by way of attempt_id, or naming another row's attempt", async () => {
    const other = await sent();
    const row = await waiting();
    const first = await claim(row);
    await finish(first, "refused");
    await ok("UPDATE accounting.sync_records SET status = 'pending' WHERE sync_id = $1", [row.syncId], "worker");
    const open = await unsettled(row);
    for (const column of ["attempt_id", "held_attempt_id", "check_attempt_id"]) {
      const held = column === "held_attempt_id" ? `${PRESENT}, ${byHand()}, ` : "";
      expect(await set(open, `${held}${column} = '${other.attemptId}'`, "owner"), column).toBe(
        `23503 sync_records_${column}_fkey`,
      );
    }
    for (const attemptId of ["NULL", `'${first}'`]) {
      expect(await set(row, `status = 'pending', attempt_id = ${attemptId}, failure_code = NULL`, "worker")).toBe("accepted");
      expect(await set(row, "provider = 'xero'", "worker")).toBe(FIXED);
      expect(await set(row, "provider = 'xero'", "app")).toBe(FIXED);
    }
  });

  it("an older accepted attempt, one a person has corrected, or one a person settled", async () => {
    const row = await sent("X1");
    const newer = await claim(row, "update", "13.00");
    await finish(newer, "accepted");
    await ok(...holdAccepted(row, newer), "worker");
    const older = `${heldFrom(row.attemptId)}`;
    expect(await set(row, older, "worker")).toBe(EVIDENCE);
    // Nor while a later send is in hand.
    await claim(row, "update", "14.00");
    expect(await set(row, older, "worker")).toBe(EVIDENCE);

    const corrected = await sent("X1");
    expect(await set(corrected, `held_amount = 14, ${byHand()}`, "app")).toBe("accepted");
    expect(await set(corrected, heldFrom(corrected.attemptId), "worker")).toBe(EVIDENCE);

    const settled = await unsettled();
    await settle(settled.attemptId, "nothing");
    await ok(
      "UPDATE accounting.sync_attempts SET late_outcome = 'accepted', late_external_id = 'X1', late_at = now() WHERE attempt_id = $1",
      [settled.attemptId],
      "worker",
    );
    expect(await set(settled, `status = 'synced', failure_code = NULL, ${heldFrom(settled.attemptId)}`, "worker")).toBe(EVIDENCE);
  });

  it("an attempt brought back in two statements, by way of status or attempt_id", async () => {
    const status = (row: Row6, assignments: string) =>
      ok(`UPDATE accounting.sync_records SET ${assignments} WHERE sync_id = $1`, [row.syncId], "worker");
    const corrected = await sent("X1");
    expect(await set(corrected, `held_amount = 14, ${byHand()}`, "app")).toBe("accepted");
    await status(corrected, "status = 'needs_attention'");
    expect(await set(corrected, `status = 'synced', ${heldFrom(corrected.attemptId)}`, "worker")).toBe(EVIDENCE);

    const emptied = await sent("X1");
    expect(await set(emptied, `status = 'pending', ${NOTHING}, ${byHand()}`, "app")).toBe("accepted");
    await status(emptied, "status = 'needs_attention'");
    expect(await set(emptied, `status = 'synced', ${heldFrom(emptied.attemptId)}`, "worker")).toBe(EVIDENCE);

    const row = await sent("X1");
    const newer = await claim(row, "update", "13.00");
    await finish(newer, "accepted");
    await ok(...holdAccepted(row, newer), "worker");
    await status(row, `status = 'needs_attention', attempt_id = '${row.attemptId}'`);
    expect(await set(row, `status = 'synced', ${heldFrom(row.attemptId)}`, "worker")).toBe(EVIDENCE);
  });

  it("an accepted create without an id keeping the removed entry's", async () => {
    const row = await sent("X1");
    const voided = await claim(row, "void");
    await finish(voided, "accepted");
    await ok(...holdAccepted(row, voided), "worker");
    const created = await claim(row);
    await finish(created, "accepted");
    const present = `status = 'synced', ${PRESENT}, held_attempt_id = '${created}', confirmed_how = 'provider', confirmed_at = now()`;
    expect(await set(row, `${present}, external_id = 'X1'`, "worker")).toBe(EVIDENCE);
    expect(await set(row, `${present}, external_id = NULL`, "worker")).toBe("accepted");
  });

  it("moving a held row to the provider of a send that was refused", async () => {
    const row = await waiting();
    const first = await claim(row);
    await finish(first, "refused");
    await ok("UPDATE accounting.sync_records SET status = 'failed' WHERE sync_id = $1", [row.syncId], "worker");
    await ok("UPDATE accounting.sync_records SET provider = 'xero' WHERE sync_id = $1", [row.syncId], "worker");
    expect(await set(row, `status = 'synced', ${PRESENT}, ${byHand()}`, "app")).toBe("accepted");
    expect(await set(row, "provider = 'simulated'", "app")).toBe(FIXED);
  });

  it("the worker clearing a late answer's flag", async () => {
    const row = await sent();
    await flag(row, row.attemptId);
    expect(await set(row, "status = 'synced', needs_check = false", "worker")).toBe(FIXED);
    expect(await set(row, "status = 'synced', needs_check = false, failure_code = NULL", "app")).toBe("accepted");
  });

  it("an attempt that says two things of its call", async () => {
    const row = await waiting();
    const open = await claim(row);
    const called = "23514 sync_attempts_called_check";
    const settledNothing = `settled_as = 'nothing', settled_by = '${company.userId}', settled_at = now()`;
    expect(await update(open, "outcome = 'not_made'")).toBe(called);
    expect(await update(open, "late_outcome = 'accepted'")).toBe("23514 sync_attempts_late_after_call_check");
    expect(await update(open, settledNothing, "app")).toBe("23514 sync_attempts_settled_unknown_check");
    await finish(open, "refused");
    expect(await update(open, settledNothing, "app")).toBe("23514 sync_attempts_settled_unknown_check");
    expect(await update(open, "late_outcome = 'unknown'")).toBe("23514 sync_attempts_late_outcome_check");
    expect(await update(open, "called_at = NULL")).toBe(FROZEN);

    const uncalled = await waiting();
    const attemptId = randomUUID();
    const insert = (simulated: boolean, provider: string) =>
      attempt(
        `INSERT INTO accounting.sync_attempts (attempt_id, company_id, sync_id, attempt_no, provider, reference,
           operation, send_key, amount, currency, entry_date, category, job_id, sequence, follows_correction,
           simulated, prior)
         VALUES ($1, $2, $3, 1, $4, 'r', 'create', gen_random_uuid(), 1, 'GBP', '2026-03-02', 'travel', $5, 0, false,
           $6, '{}')`,
        [attemptId, company.id, uncalled.syncId, provider, company.jobId, simulated],
        "worker",
      );
    expect(await insert(false, "simulated")).toBe("23514 sync_attempts_simulated_check");
    expect(await insert(true, "xero")).toBe("23514 sync_attempts_simulated_check");
    expect(await insert(true, "simulated")).toBe("accepted");
    expect(await update(attemptId, "outcome = 'refused'")).toBe(called);
    expect(await update(attemptId, "outcome = 'not_made'")).toBe("accepted");
    expect(await update(attemptId, "called_at = now()")).toBe(FROZEN);
    expect(await update(attemptId, "late_outcome = 'accepted'")).toBe("23514 sync_attempts_late_after_call_check");
  });
});

// Every kind of write of §4.3 to §4.6 that the cases above do not make, so that no rule refuses one.
describe("the writes the rules allow", () => {
  const status = (row: Row6, assignments: string, role: Role = "worker") =>
    ok(`UPDATE accounting.sync_records SET ${assignments} WHERE sync_id = $1`, [row.syncId], role);

  it.each(["refused", "not_reached"])("%s: again, failed, a person needed; flagged; then a new default", async (outcome) => {
    for (const then of [
      "status = 'pending'",
      "status = 'failed', attempt_count = 1, next_attempt_at = now()",
      "status = 'needs_attention', attempt_count = 5, failure_code = 'max_retries'",
      "status = 'needs_attention', needs_check = true, attempt_count = 1",
    ]) {
      const row = await waiting();
      await finish(await claim(row), outcome);
      await status(row, `${then}, leased_until = NULL`);
      if (!then.includes("needs_check")) await status(row, "provider = 'xero'");
    }
  });

  it("not_made: waiting again, or done", async () => {
    for (const then of ["pending", "not_needed"]) {
      const row = await waiting();
      const attemptId = randomUUID();
      await ok(
        `INSERT INTO accounting.sync_attempts (attempt_id, company_id, sync_id, attempt_no, provider, reference,
           operation, send_key, amount, currency, entry_date, category, job_id, sequence, follows_correction,
           simulated, prior)
         VALUES ($1, $2, $3, 1, 'simulated', 'r', 'create', gen_random_uuid(), 1, 'GBP', '2026-03-02', 'travel', $4, 0,
           false, true, '{}')`,
        [attemptId, company.id, row.syncId, company.jobId],
        "worker",
      );
      await status(row, `status = 'syncing', attempt_id = '${attemptId}', leased_until = now()`);
      expect(await update(attemptId, "outcome = 'not_made', finished_at = now()")).toBe("accepted");
      await status(row, `status = '${then}', leased_until = NULL`);
      await status(row, "provider = 'xero'");
    }
  });

  it("accepted on a flagged row: held, still flagged, the flag answered by a person", async () => {
    const row = await waiting();
    const open = await claim(row);
    await status(row, "needs_check = true");
    await finish(open, "accepted", "X1");
    await ok(...holdAccepted(row, open, "", "needs_attention"), "worker");
    expect(await set(row, `status = 'synced', ${byHand()}`, "app")).toBe("accepted");
  });

  it("a late refusal of an unsettled send frees the row, for the worker to move", async () => {
    const row = await unsettled();
    expect(await update(row.attemptId, "late_outcome = 'refused', late_at = now()")).toBe("accepted");
    await status(row, "status = 'failed', failure_code = NULL, attempt_count = 1, next_attempt_at = now()");
    await status(row, "provider = 'xero'");
  });

  it("a flagged row that moved: `attempt` puts it back, in two statements", async () => {
    const row = await unsettled();
    await settle(row.attemptId, "nothing");
    await status(row, "status = 'pending', failure_code = NULL", "app");
    await status(row, "provider = 'xero'", "app");
    expect(await update(row.attemptId, "late_outcome = 'accepted', late_external_id = 'X1', late_at = now()")).toBe(
      "accepted",
    );
    await flag(row, row.attemptId);
    await status(row, `status = 'synced', failure_code = NULL, ${heldFrom(row.attemptId).replace("'provider'", "'by_hand'").replace("confirmed_by = NULL", `confirmed_by = '${company.userId}'`)}, needs_check = false`, "app");
    await status(row, "provider = 'simulated'", "app");
  });

  it("a person's answer from a waiting, failed or excluded row, then a new default", async () => {
    for (const from of ["pending", "failed", "not_needed"]) {
      const row = await waiting();
      await status(row, `status = '${from}'`);
      await status(row, `excluded_at = now(), excluded_by = '${company.userId}', exclude_reason = 'already entered by hand'`, "app");
      await status(row, "excluded_at = NULL, excluded_by = NULL, exclude_reason = NULL", "app");
      await status(row, `status = 'synced', ${PRESENT}, ${byHand()}`, "app");
      await status(row, `status = 'not_needed', ${NOTHING}, ${byHand()}`, "app");
      await status(row, "provider = 'xero'", "app");
    }
  });
});

describe("sync_attempts", () => {
  it("freezes the payload and writes each answer once", async () => {
    const row = await unsettled();
    const change = (assignments: string, role: Role) =>
      attempt(`UPDATE accounting.sync_attempts SET ${assignments} WHERE attempt_id = $1`, [row.attemptId], role);
    for (const payload of ["amount = 1", "prior = '{}'", "send_key = gen_random_uuid()", "provider = 'xero'"]) {
      expect(await change(payload, "owner"), payload).toBe(FROZEN);
    }
    expect(await change("outcome = 'accepted'", "worker")).toBe(FROZEN);
    expect(await change("external_id = 'late'", "worker")).toBe(FROZEN);
    expect(await change("called_at = now() + interval '1 second'", "worker")).toBe(FROZEN);
    expect(await change("late_outcome = 'refused', late_at = now()", "worker")).toBe("accepted");
    expect(await change("late_outcome = 'accepted'", "worker")).toBe(FROZEN);
    await settle(row.attemptId, "nothing");
    expect(await change("settled_as = 'current'", "app")).toBe(FROZEN);
  });
});

describe("checks", () => {
  it("synced holds something, syncing has a lease, a flag only where a person is needed", async () => {
    const row = await waiting();
    const check = "23514 sync_records_status_check";
    expect(await set(row, "status = 'synced'", "worker")).toBe(check);
    expect(await set(row, "status = 'syncing'", "worker")).toBe(check);
    expect(await set(row, "needs_check = true", "worker")).toBe(check);
  });
  it("a hand confirmation names its person, and a null does not slip past", async () => {
    const row = await sent();
    const check = "23514 sync_records_confirmed_check";
    expect(await set(row, "confirmed_how = 'by_hand', confirmed_by = NULL", "app")).toBe(check);
    expect(await set(row, `confirmed_how = NULL, confirmed_by = NULL, confirmed_at = NULL`, "owner")).not.toBe("accepted");
  });
});

describe("the simulated provider", () => {
  it.each([
    ["ledger", false],
    ["ledger_test_x", false],
    ["ledgerxtest", false],
    ["ledger_test", true],
  ])("%s is a test database: %s", async (name, is) => {
    expect((await rows("SELECT accounting.is_test_database($1) AS is", [name], "app"))[0]).toEqual({ is });
  });
});

describe("on a database that is no test database", () => {
  it("neither a provider nor an attempt is the simulated one", async () => {
    const row = await waiting();
    const attemptId = await claim(row);
    const statements: [string, unknown[]][] = [
      [
        "INSERT INTO accounting.providers (company_id, provider, enabled, changed_by) VALUES ($1, 'simulated', true, $2)",
        [company.id, company.userId],
      ],
      ["UPDATE accounting.sync_attempts SET outcome = 'unknown' WHERE attempt_id = $1", [attemptId]],
    ];
    const found: (string | undefined)[] = [];
    for (const [text, values] of statements) {
      await pools.owner
        .inTransaction(async (client) => {
          await client.query(
            "CREATE OR REPLACE FUNCTION accounting.is_test_database(name text) RETURNS boolean LANGUAGE sql IMMUTABLE AS 'SELECT false'",
          );
          try {
            await client.query(text, values);
            found.push("accepted");
          } catch (error) {
            found.push((error as { constraint?: string }).constraint);
          }
          throw new Error("roll back");
        })
        .catch(() => undefined);
    }
    expect(found).toEqual(["providers_simulated_test_only", "sync_attempts_simulated_test_only"]);
  });
});

const TABLES = ["providers", "send_requests", "settings", "sweep_state", "sync_attempts", "sync_records"];

describe("grants", () => {
  const columns = async (role: string, table: string, privilege: string) =>
    (
      await rows<{ attname: string }>(
        `SELECT attname FROM pg_attribute WHERE attrelid = $2::regclass AND attnum > 0 AND NOT attisdropped
           AND has_column_privilege($1, $2::regclass, attname, $3) ORDER BY attname`,
        [role, `accounting.${table}`, privilege],
      )
    ).map((row) => row.attname);
  const all = async (table: string) => columns("ledger_app", table, "SELECT");
  const without = (list: string[], out: string[]) => list.filter((name) => !out.includes(name));

  it.each(TABLES)("%s: no delete or truncate, and nothing for the runtime role", async (table) => {
    const found = await rows(
      `SELECT has_table_privilege(r, $1, 'DELETE') AS d, has_table_privilege(r, $1, 'TRUNCATE') AS t
         FROM unnest(ARRAY['ledger_app','ledger_worker']) AS r`,
      [`accounting.${table}`],
    );
    expect(found).toEqual([{ d: false, t: false }, { d: false, t: false }]);
    expect(await columns("ledger_runtime", table, "SELECT")).toEqual([]);
  });

  it("gives each role the columns of §3.4", async () => {
    expect(await columns("ledger_app", "sync_records", "INSERT")).toEqual([]);
    expect(await columns("ledger_app", "sync_records", "UPDATE")).toEqual(
      without(await all("sync_records"), [
        "sync_id", "company_id", "record_id", "job_id", "approved_on", "reference", "currency", "leased_until",
        "first_attempt_at", "created_at",
      ]),
    );
    expect(await columns("ledger_worker", "sync_records", "UPDATE")).toEqual(
      without(await all("sync_records"), ["record_id", "reference", "excluded_at", "excluded_by", "exclude_reason", "answer_note"]),
    );
    expect(await columns("ledger_app", "sync_attempts", "UPDATE")).toEqual(["settled_as", "settled_at", "settled_by"]);
    expect(await columns("ledger_app", "sync_attempts", "INSERT")).toEqual([]);
    expect(await columns("ledger_worker", "sync_attempts", "UPDATE")).toEqual([
      "called_at", "error_code", "external_id", "finished_at", "late_at", "late_external_id", "late_outcome", "outcome",
    ]);
    for (const table of ["settings", "providers"]) {
      expect(await columns("ledger_worker", table, "UPDATE")).toEqual([]);
      expect(await columns("ledger_worker", table, "INSERT")).toEqual([]);
      expect(await columns("ledger_app", table, "INSERT")).toEqual(await all(table));
    }
    for (const role of ["ledger_app", "ledger_worker"]) {
      expect(await columns(role, "send_requests", "UPDATE")).toEqual(["ended_at", "ended_how"]);
    }
    expect(await columns("ledger_worker", "send_requests", "INSERT")).toEqual([]);
    expect(await columns("ledger_app", "sweep_state", "INSERT")).toEqual([]);
    expect(await columns("ledger_app", "sweep_state", "UPDATE")).toEqual(await all("sweep_state"));
  });
});
