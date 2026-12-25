import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestPools, runMigrations, type TestPools } from "../testing";
import { MIGRATIONS_FOLDER } from "./migrate";

// The generated and custom migrations, applied to the test database by the global
// setup, reviewed against spec §3.2 to §3.6. Modules add their own schemas and
// migrations. The journal, schema and `public` checks cover the whole database; the
// table, column, index, constraint and trigger checks look only at the platform's
// own schemas, and each module tests its own objects.

let pools: TestPools;
beforeAll(() => {
  pools = createTestPools();
});
afterAll(async () => {
  await pools.end();
});

interface JournalEntry {
  readonly tag: string;
  readonly when: number;
}

function journalEntries(): JournalEntry[] {
  const journal = readFileSync(path.join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8");
  return (JSON.parse(journal) as { entries: JournalEntry[] }).entries;
}

/** The schemas drizzle.config.ts declares. Read as text: importing it would load the owner configuration. */
function declaredSchemas(): string[] {
  const config = readFileSync(path.join(MIGRATIONS_FOLDER, "..", "drizzle.config.ts"), "utf8");
  const list = /^\s*schemaFilter:\s*\[([^\]]*)\]/m.exec(config)?.[1];
  if (list === undefined) throw new Error("drizzle.config.ts has no schemaFilter list");
  return [...list.matchAll(/["']([^"']+)["']/g)].map((match) => match[1]!);
}

async function rows<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(sql, values)).rows as T[]);
}

/** Every foreign key on a table, as the catalogue describes it. */
async function foreignKeys(table: string): Promise<{ conname: string; definition: string }[]> {
  return rows(
    `SELECT conname, pg_get_constraintdef(oid) AS definition FROM pg_constraint
      WHERE conrelid = $1::regclass AND contype = 'f' ORDER BY conname`,
    [table],
  );
}

/** PA-04 (Phase 1 spec 3.7): the one foreign key each platform table has. */
const companyKey = (conname: string) => [
  { conname, definition: "FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT" },
];

describe("migrations on the test database", () => {
  it("records every journal entry, Phase 0's three first, and applying again is a no-op", async () => {
    const journal = journalEntries();
    expect(journal.slice(0, 3).map((entry) => entry.tag)).toEqual([
      "0000_platform_tables",
      "0001_platform_grants",
      "0002_platform_immutability",
    ]);
    // Drizzle skips a migration whose `when` is not later than the last one applied. A rebuilt
    // database applies every entry whatever the order, so the order is checked on the journal.
    const whens = journal.map((entry) => entry.when);
    expect(whens).toEqual([...new Set(whens)].sort((a, b) => a - b));
    // The database records no tags, only each entry's `when`: that ties its rows to the journal.
    const applied = async () =>
      (await rows<{ at: string }>("SELECT created_at::text AS at FROM drizzle.__drizzle_migrations ORDER BY id")).map(
        (row) => Number(row.at),
      );
    const before = await applied();
    expect(before).toEqual(whens);
    await pools.owner.withClient((client) => runMigrations(client));
    expect(await applied()).toEqual(before);
  });

  it("creates the platform schemas, no schema drizzle.config.ts does not declare, and no relation in public", async () => {
    const schemas = await rows<{ nspname: string }>(
      `SELECT nspname FROM pg_namespace
        WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema'
        ORDER BY nspname`,
    );
    const names = schemas.map((s) => s.nspname);
    const platformSchemas = ["audit", "drizzle", "intelligence", "public"];
    expect(names).toEqual(expect.arrayContaining(platformSchemas));
    // Other db test files create their own throwaway schemas (test files run in no fixed
    // order); each is named here, so any OTHER undeclared schema is still a failure.
    const knownTestSchemas = ["uow_probe"];
    const allowed = new Set([...platformSchemas, ...declaredSchemas(), ...knownTestSchemas]);
    expect(names.filter((name) => !allowed.has(name))).toEqual([]);
    const inPublic = (
      await rows<{ relname: string }>(
        `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind IN ('r','v','m','S','f','p') ORDER BY c.relname`,
      )
    ).map((row) => row.relname);
    expect(
      inPublic,
      `Found in schema public: ${inPublic.join(", ")}. The test database rebuild does not clear public, ` +
        "so these stay until removed by hand. Fix what created them first, then remove them.",
    ).toEqual([]);
  });

  it("creates exactly the three Phase 0 tables", async () => {
    const tables = await rows<{ t: string }>(
      `SELECT table_schema || '.' || table_name AS t FROM information_schema.tables
        WHERE table_schema IN ('audit','intelligence') ORDER BY 1`,
    );
    expect(tables.map((t) => t.t)).toEqual([
      "audit.audit_entries",
      "intelligence.event_log",
      "intelligence.event_outbox",
    ]);
  });
});

describe("T-1 audit.audit_entries (spec 3.2)", () => {
  it("has the specified columns, types, nullability and defaults", async () => {
    const columns = await rows<{
      column_name: string;
      data_type: string;
      is_nullable: string;
      column_default: string | null;
      identity_generation: string | null;
    }>(
      `SELECT column_name, data_type, is_nullable, column_default, identity_generation
         FROM information_schema.columns
        WHERE table_schema = 'audit' AND table_name = 'audit_entries' ORDER BY ordinal_position`,
    );
    const summary = columns.map(
      (c) => `${c.column_name} ${c.data_type} ${c.is_nullable === "NO" ? "not null" : "null"}`,
    );
    expect(summary).toEqual([
      "audit_id uuid not null",
      "sequence_no bigint not null",
      "company_id uuid not null",
      "entry_type text not null",
      "actor_id uuid null",
      "actor_role text not null",
      "occurred_at timestamp with time zone not null",
      "source_object_type text not null",
      "source_object_id uuid not null",
      "destination_object_type text null",
      "destination_object_id uuid null",
      "job_id uuid null",
      "site_id uuid null",
      "client_id uuid null",
      "previous_value jsonb null",
      "new_value jsonb null",
      "external_reference text null",
      "metadata jsonb not null",
      "causation_event_id uuid null",
      "causation_actor_id uuid null",
    ]);
    const byName = Object.fromEntries(columns.map((c) => [c.column_name, c]));
    expect(byName.audit_id!.column_default).toBe("gen_random_uuid()");
    expect(byName.occurred_at!.column_default).toBe("now()");
    expect(byName.metadata!.column_default).toContain("'{}'");
    expect(byName.sequence_no!.identity_generation).toBe("ALWAYS");
    expect(byName.company_id!.column_default).toBeNull();
  });

  it("has only the primary key as an index, no unique constraint on sequence_no, and the company foreign key", async () => {
    const indexes = await rows<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'audit' AND tablename = 'audit_entries'",
    );
    expect(indexes.map((i) => i.indexname)).toEqual(["audit_entries_pkey"]);
    const uniques = await rows(
      `SELECT 1 FROM pg_constraint WHERE conrelid = 'audit.audit_entries'::regclass AND contype = 'u'`,
    );
    expect(uniques).toEqual([]);
    expect(await foreignKeys("audit.audit_entries")).toEqual(companyKey("audit_entries_company_id_fkey"));
  });

  it("has the seven CHECK constraints of the spec", async () => {
    const checks = await rows<{ conname: string }>(
      `SELECT conname FROM pg_constraint WHERE conrelid = 'audit.audit_entries'::regclass AND contype = 'c' ORDER BY conname`,
    );
    expect(checks).toHaveLength(7);
  });
});

describe("T-2 intelligence.event_outbox (spec 3.3)", () => {
  it("has the specified columns, types, nullability and defaults", async () => {
    const columns = await rows<{
      column_name: string;
      data_type: string;
      is_nullable: string;
      column_default: string | null;
    }>(
      `SELECT column_name, data_type, is_nullable, column_default
         FROM information_schema.columns
        WHERE table_schema = 'intelligence' AND table_name = 'event_outbox' ORDER BY ordinal_position`,
    );
    expect(columns.map((c) => `${c.column_name} ${c.data_type} ${c.is_nullable === "NO" ? "not null" : "null"}`)).toEqual([
      "outbox_id uuid not null",
      "event_id uuid not null",
      "event_type text not null",
      "event_version text not null",
      "source_module text not null",
      "company_id uuid not null",
      "actor_id uuid null",
      "source_object_type text not null",
      "source_object_id uuid not null",
      "payload jsonb not null",
      "job_id uuid null",
      "causation_event_id uuid null",
      "causation_actor_id uuid null",
      "occurred_at timestamp with time zone not null",
      "created_at timestamp with time zone not null",
      "status text not null",
      "retry_count integer not null",
      "next_attempt_at timestamp with time zone not null",
      "locked_at timestamp with time zone null",
      "locked_by text null",
      "delivered_subscribers ARRAY not null",
      "last_error text null",
      "delivered_at timestamp with time zone null",
      "dead_lettered_at timestamp with time zone null",
    ]);
    const byName = Object.fromEntries(columns.map((c) => [c.column_name, c]));
    expect(byName.event_version!.column_default).toBe("'1.0'::text");
    expect(byName.status!.column_default).toBe("'pending'::text");
    expect(byName.retry_count!.column_default).toBe("0");
    expect(byName.next_attempt_at!.column_default).toBe("now()");
    expect(byName.delivered_subscribers!.column_default).toBe("'{}'::text[]");
  });

  it("has exactly the four specified indexes, the partial ones with the specified predicates", async () => {
    const indexes = await rows<{ indexname: string; indexdef: string }>(
      `SELECT indexname, indexdef FROM pg_indexes
        WHERE schemaname = 'intelligence' AND tablename = 'event_outbox' ORDER BY indexname`,
    );
    expect(indexes.map((i) => i.indexname)).toEqual([
      "event_outbox_event_id_key",
      "event_outbox_pkey",
      "event_outbox_processing_idx",
      "event_outbox_ready_idx",
    ]);
    const byName = Object.fromEntries(indexes.map((i) => [i.indexname, i.indexdef]));
    expect(byName.event_outbox_ready_idx).toContain("(next_attempt_at, created_at)");
    expect(byName.event_outbox_ready_idx).toMatch(/WHERE .*status.*pending.*failed/s);
    expect(byName.event_outbox_processing_idx).toContain("(locked_at)");
    expect(byName.event_outbox_processing_idx).toMatch(/WHERE .*status.*processing/s);
    expect(byName.event_outbox_event_id_key).toContain("UNIQUE");
  });

  it("has the ten CHECK constraints of the spec and the company foreign key", async () => {
    const checks = await rows(
      `SELECT conname FROM pg_constraint WHERE conrelid = 'intelligence.event_outbox'::regclass AND contype = 'c'`,
    );
    expect(checks).toHaveLength(10);
    expect(await foreignKeys("intelligence.event_outbox")).toEqual(companyKey("event_outbox_company_id_fkey"));
  });
});

describe("T-3 intelligence.event_log (spec 3.4)", () => {
  it("has event_id as the primary key and no other index", async () => {
    const indexes = await rows<{ indexname: string; indexdef: string }>(
      "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'intelligence' AND tablename = 'event_log'",
    );
    expect(indexes.map((i) => i.indexname)).toEqual(["event_log_pkey"]);
    expect(indexes[0]!.indexdef).toContain("(event_id)");
  });

  it("has the company foreign key and no other", async () => {
    expect(await foreignKeys("intelligence.event_log")).toEqual(companyKey("event_log_company_id_fkey"));
  });

  it("has the specified columns, nullability and defaults", async () => {
    const columns = await rows<{
      column_name: string;
      is_nullable: string;
      column_default: string | null;
    }>(
      `SELECT column_name, is_nullable, column_default FROM information_schema.columns
        WHERE table_schema = 'intelligence' AND table_name = 'event_log' ORDER BY ordinal_position`,
    );
    expect(columns.map((c) => `${c.column_name} ${c.is_nullable === "NO" ? "not null" : "null"}`)).toEqual([
      "event_log_id not null",
      "event_id not null",
      "event_type not null",
      "event_version not null",
      "source_module not null",
      "company_id not null",
      "actor_id null",
      "source_object_type not null",
      "source_object_id not null",
      "payload not null",
      "job_id null",
      "causation_event_id null",
      "causation_actor_id null",
      "occurred_at not null",
      "logged_at not null",
    ]);
    const byName = Object.fromEntries(columns.map((c) => [c.column_name, c]));
    expect(byName.event_log_id!.column_default).toBe("gen_random_uuid()");
    expect(byName.logged_at!.column_default).toBe("now()");
    expect(byName.occurred_at!.column_default).toBeNull();
  });

  it("has the two causation CHECK constraints", async () => {
    const checks = await rows(
      `SELECT conname FROM pg_constraint WHERE conrelid = 'intelligence.event_log'::regclass AND contype = 'c'`,
    );
    expect(checks).toHaveLength(2);
  });
});

describe("immutability triggers (3.5)", () => {
  it("creates the four enabled triggers on T-1 and T-3, and no other in the platform's schemas", async () => {
    const triggers = await rows<{ tgname: string; tgrelid: string; tgenabled: string }>(
      `SELECT t.tgname, t.tgrelid::regclass::text AS tgrelid, t.tgenabled FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE NOT t.tgisinternal AND n.nspname IN ('audit','intelligence','drizzle') ORDER BY t.tgname`,
    );
    expect(triggers).toEqual([
      { tgname: "audit_entries_no_truncate", tgrelid: "audit.audit_entries", tgenabled: "O" },
      { tgname: "audit_entries_no_update_delete", tgrelid: "audit.audit_entries", tgenabled: "O" },
      { tgname: "event_log_no_truncate", tgrelid: "intelligence.event_log", tgenabled: "O" },
      { tgname: "event_log_no_update_delete", tgrelid: "intelligence.event_log", tgenabled: "O" },
    ]);
  });
});
