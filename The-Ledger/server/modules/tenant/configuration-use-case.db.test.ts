import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  buildRegistries,
  createExecutionContext,
  createLogger,
  createSystemContext,
  createTestPools,
  toCompanyId,
  type ExecutionContext,
  type TestPools,
  type UnitOfWork,
  type UnitOfWorkRunner,
  type UserAuthorityPort,
} from "../../platform/testing/index";
import { ForbiddenError } from "../../platform";
import { updateTenantConfiguration, type UpdateConfigurationInput } from "./application/configuration-service";
import { InvalidValueError, NotAuthorisedError, TenantNotActiveError } from "./domain/errors";
import { tenantModule } from "./index";
import { tenantRepository } from "./infrastructure/tenant-repository";
import { statementsDuring } from "../../scripts/tenant-statement-spy";

// UC-06 called directly (Phase 1 spec §9.17): the cases the gate cannot make over HTTP, with the
// gate's assertions. The edge inputs and the answer the specification gives for each are copied
// from the gate's support files.

let pools: TestPools;
let runner: UnitOfWorkRunner;

beforeAll(() => {
  pools = createTestPools();
  runner = buildRegistries({
    modules: [tenantModule],
    process: "script",
    pool: pools.app,
    logger: createLogger({ service: "api", level: "fatal" }),
    nodeEnv: "test",
  }).runner;
});
afterAll(async () => {
  await pools.end();
});

async function owner<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(sql, values)).rows as T[]);
}

/** A user of each company made here, so that `updated_by` may name them (Phase 2 spec §3.10). */
const users = new Map<string, string>();

async function seedUser(companyId: string): Promise<void> {
  const [row] = await owner<{ user_id: string }>(
    "INSERT INTO identity.users (company_id, display_name) VALUES ($1, 'Test user') RETURNING user_id",
    [companyId],
  );
  users.set(companyId, row!.user_id);
}

/** The company's seeded user; an unknown one for a company that has none, which can write nothing. */
const userOf = (companyId: string): string => users.get(companyId) ?? randomUUID();

/** Written by the owner: set-up, with no audit entry and no event. */
async function company(status: "active" | "suspended" | "terminated" = "active"): Promise<string> {
  const id = randomUUID();
  await owner(
    `INSERT INTO tenant.companies (company_id, name, status, terminated_at)
     VALUES ($1, 'Use case', $2, CASE WHEN $2 = 'terminated' THEN now() END)`,
    [id, status],
  );
  await owner(
    "INSERT INTO tenant.configurations (company_id, legal_name, default_currency) VALUES ($1, 'Use case', 'GBP')",
    [id],
  );
  await seedUser(id);
  return id;
}

/** The module's own rows that a call could change. */
const snapshot = (id: string) =>
  owner(
    `SELECT (SELECT to_jsonb(t) FROM tenant.companies t WHERE company_id = $1) AS company,
            (SELECT to_jsonb(t) FROM tenant.configurations t WHERE company_id = $1) AS configuration`,
    [id],
  );

/**
 * The write statements sent while `work` runs, on any table: the audit entry and the event are
 * written by the platform, whose tables a module file may not name. "Nothing written" is no
 * write statement and unchanged rows.
 */
async function writesDuring(work: () => Promise<unknown>): Promise<string[]> {
  const sent = await statementsDuring(pools.owner, work);
  // So that no write can mean "none was sent" only when the spy saw the unit at all.
  expect(sent.at(-1)?.text).toMatch(/^(COMMIT|ROLLBACK)/);
  return sent.map(({ text }) => text).filter((text) => /\b(insert\s+into|update\s+"|delete\s+from)/i.test(text));
}

const userContext = (id: string, role: "ceo" | "pm" | "worker" = "ceo") =>
  createExecutionContext({ companyId: toCompanyId(id), actor: { kind: "user", role, userId: userOf(id) } });

/** Stands for Identity: confirms whoever asks. */
const confirming: UserAuthorityPort = { check: async () => null, lockAndConfirm: async () => {} };

const update = (uow: UnitOfWork, input: UpdateConfigurationInput, userAuthority = confirming) =>
  updateTenantConfiguration({ repository: tenantRepository, userAuthority }, uow, input);

const call = (context: ExecutionContext, input: UpdateConfigurationInput) =>
  runner.run("tenant", context, (uow) => update(uow, input));

const ATTEMPT = { legalName: "Refused Ltd" };

describe("UC-06: only the CEO", () => {
  const CONTEXTS: [string, (id: string) => ExecutionContext][] = [
    ["a PM", (id) => userContext(id, "pm")],
    ["a worker", (id) => userContext(id, "worker")],
    [
      "a portal user",
      (id) =>
        createExecutionContext({
          companyId: toCompanyId(id),
          actor: { kind: "portal_user", portalAccountId: randomUUID(), clientId: randomUUID(), role: "client" },
        }),
    ],
    ["a system actor", (id) => createSystemContext(id, "identity.createInitialCeo")],
  ];

  it.each(CONTEXTS)("refuses %s and writes nothing", async (_who, context) => {
    const id = await company();
    const before = await snapshot(id);
    const writes = await writesDuring(() => expect(call(context(id), ATTEMPT)).rejects.toThrow(NotAuthorisedError));
    expect(writes).toEqual([]);
    expect(await snapshot(id)).toEqual(before);
  });

  it("refuses a CEO context with causation before the unit is touched", async () => {
    const touched = "the refused use case touched the unit";
    const untouchable = new Proxy(
      {},
      {
        get: () => {
          throw new Error(touched);
        },
      },
    );
    const actor = { kind: "user", userId: randomUUID(), role: "ceo" };
    const fake = (causation: object | null) =>
      ({
        context: { companyId: randomUUID(), actor, causation },
        tx: untouchable,
        audit: untouchable,
        events: untouchable,
      }) as unknown as UnitOfWork;

    await expect(update(fake({ eventId: randomUUID(), actorId: null }), ATTEMPT)).rejects.toThrow(NotAuthorisedError);
    // Without the causation the same fake reaches the unit, so the causation is what refused it.
    await expect(update(fake(null), ATTEMPT)).rejects.toThrow(touched);
  });
});

describe("UC-06: the status is checked by the use case", () => {
  it.each(["suspended", "terminated"] as const)("refuses a %s company and writes nothing", async (status) => {
    const id = await company(status);
    const before = await snapshot(id);
    const writes = await writesDuring(() => expect(call(userContext(id), ATTEMPT)).rejects.toThrow(TenantNotActiveError));
    expect(writes).toEqual([]);
    expect(await snapshot(id)).toEqual(before);
  });
});

describe("UC-06: an input with no field to change", () => {
  it.each([
    ["{}", {}],
    ["only undefined values", { legalName: undefined, address: undefined }],
  ])('refuses %s as InvalidValueError("configuration", "required")', async (_what, input) => {
    const id = await company();
    const before = await snapshot(id);
    let error: unknown;
    const writes = await writesDuring(async () => {
      error = await call(userContext(id), input).then(
        () => undefined,
        (caught: unknown) => caught,
      );
    });
    expect(writes).toEqual([]);
    expect(error).toBeInstanceOf(InvalidValueError);
    expect(error).toMatchObject({ field: "configuration", rule: "required" });
    expect(await snapshot(id)).toEqual(before);
    // The control: the same call with a field writes the change, its audit entry and its event.
    const written = await writesDuring(() =>
      expect(call(userContext(id), { address: "2 High Street" })).resolves.toMatchObject({ changed: true }),
    );
    expect(written).toHaveLength(3);
  });
});

describe("G2-148: the actor is confirmed in the unit of the change (Phase 2 spec §4.9)", () => {
  const refusing = () => {
    const lockAndConfirm = vi.fn(async (_uow: UnitOfWork, _roles: readonly string[]): Promise<void> => {
      throw new ForbiddenError();
    });
    return { lockAndConfirm, port: { check: async () => null, lockAndConfirm } };
  };
  const refusedCall = (id: string, input: UpdateConfigurationInput, port: UserAuthorityPort) =>
    runner.run("tenant", userContext(id), (uow) => update(uow, input, port));

  it.each([
    ["a change", ATTEMPT],
    ["a request that would change nothing", { legalName: "Use case" }],
  ])("refuses %s and writes nothing", async (_what, input) => {
    const id = await company();
    const before = await snapshot(id);
    const { lockAndConfirm, port } = refusing();
    const writes = await writesDuring(() => expect(refusedCall(id, input, port)).rejects.toThrow(ForbiddenError));
    expect(writes).toEqual([]);
    expect(await snapshot(id)).toEqual(before);
    expect(lockAndConfirm.mock.calls.map(([, roles]) => roles)).toEqual([["ceo"]]);

    // The control: a confirming port writes.
    const written = await writesDuring(() => call(userContext(id), ATTEMPT));
    expect(written).toHaveLength(3);
  });

  it.each(["suspended", "terminated"] as const)("asks nothing for a %s company", async (status) => {
    const id = await company(status);
    const { lockAndConfirm, port } = refusing();
    await expect(refusedCall(id, ATTEMPT, port)).rejects.toThrow(TenantNotActiveError);
    expect(lockAndConfirm).not.toHaveBeenCalled();
  });
});

// --- the text rules (G1-47's direct side) -----------------------------------

/** A small seeded generator (mulberry32), so that a failing input can be produced again. */
function createPrng(seed: number) {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number): number => min + Math.floor(next() * (max - min + 1));
  return { int, pick: <T>(items: readonly T[]): T => items[int(0, items.length - 1)]! };
}

const EDGE_SEED = 1_947_047;

const TEXT_FIELDS = ['legalName', 'address', 'contactEmail', 'contactPhone', 'website'] as const;
type TextField = (typeof TEXT_FIELDS)[number];

const MAX: Readonly<Record<TextField, number>> = { legalName: 200, address: 500, contactEmail: 254, contactPhone: 40, website: 300 };

/** Spec 3.1.9, plus NUL, which PostgreSQL text cannot hold (PM ruling: refused with 400). */
const FORBIDDEN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
// An unpaired surrogate is refused too (PM ruling): the database would store a different character. With `u`, a
// valid pair is one code point and does not match.
const UNPAIRED_SURROGATE = /\p{Surrogate}/u;
const PATTERN: Partial<Record<TextField, RegExp>> = {
  contactEmail: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, // spec 4.1 names the prototype's `isEmail`
  contactPhone: /^[0-9+()./ -]+$/,
  website: /^https?:\/\/\S+$/,
};

interface Verdict {
  readonly accepted: boolean;
  /** What must be stored if accepted. */
  readonly stored: string;
}

function verdict(field: TextField, input: string): Verdict {
  const value = input.trim();
  const basic = value !== '' && [...value].length <= MAX[field] && !FORBIDDEN.test(value) && !UNPAIRED_SURROGATE.test(value);
  // The sentence decides, not the pattern (PM ruling): the last label has at least two characters, counted as code
  // points, so `a@b.co.` (empty last label) and `a@b.𝒜` (one character) are refused.
  const lastLabel = field !== 'contactEmail' || [...value.split('.').at(-1)!].length >= 2;
  const accepted = basic && (PATTERN[field]?.test(value) ?? true) && lastLabel;
  return { accepted, stored: value };
}

const PADS = [' ', '   ', '\t', '\n', '\r\n', '\u00a0', '\u2003', '\ufeff', '\u2028', '\u2029', '\u0085', '\u0001', '\u001f', '\u007f', '\u009f', '\u200b'];
const INSIDE = [' ', '\t', '\n', '\u0000', '\u0001', '\u001f', '\u007f', '\u0085', '\u009f', '\u2028', '\u2029', '\u00a0', '\u200b', '\ufeff', '𝒜', "'", '\\', '%', '\ud800', '\udc00', '\udc00\ud800', '\ud800\udc00'];
const ASTRAL = '𝒜';

/** A value of exactly `length` characters in the field's own shape (shorter shapes are padded from the inside). */
function shaped(field: TextField, length: number, filler = 'a'): string {
  if (field === 'contactEmail') return length < 6 ? filler.repeat(length) : `${filler.repeat(length - 5)}@b.co`;
  if (field === 'contactPhone') return '1'.repeat(length);
  if (field === 'website') return length < 8 ? 'h'.repeat(length) : `http://${filler.repeat(length - 7)}`;
  return filler.repeat(length);
}

const BASE: Readonly<Record<TextField, string>> = {
  legalName: 'Acme Trading',
  address: '1 High Street, Leeds',
  contactEmail: 'office@acme.example',
  contactPhone: '+44 (0)113 496-0000',
  website: 'https://acme.example/a',
};

const BOUNDARIES: Readonly<Record<TextField, readonly string[]>> = {
  legalName: ['A', "Robert'); DROP TABLE x;--", 'Ω', '  Acme '],
  address: ['A', 'Flat 2 / 1 High St.', 'x  y'],
  contactEmail: [
    'a@b.co', 'a@b.c', 'a@.co', '@b.co', 'a@b', 'a@bco', 'a@@b.co', 'a@b@c.co', 'a b@c.co', 'a@b c.co', 'a@b..co', 'a@b.co.', '.a@b.co', 'a+t@b.co.uk',
    'é@ü.de', 'a@b.\u00a0co', 'a@b.𝒜', 'a@b.𝒜𝒜',
  ],
  contactPhone: ['1', '+', '()', '- -', '0113 496 0000', '07x', '1\u00a02', '１２３', '1;2', '1_2', '1#', '+1.(2)/3-4'],
  website: [
    'http://a', 'https://a', 'http://', 'https://', 'HTTP://a', 'Http://a', 'ftp://a', 'javascript:alert(1)', 'http:/a', '//a', 'a.com', 'http://a b',
    'http://a\u00a0b', 'http://<x>', 'http:// a', 'http://ü.de',
  ],
};

const RANDOM_ALPHABET = ['a', 'b', 'Z', '1', '0', ' ', '.', '@', '+', '(', ')', '-', '/', ':', 'é', '𝒜', '\t', '\n', '\u0085', '\u00a0', '\u2028', '\u007f', '_'];

/** Every deterministic boundary, then `random` seeded strings. */
function edgeInputs(field: TextField, random = 40): string[] {
  const base = BASE[field];
  const max = MAX[field];
  const middle = Math.ceil(base.length / 2);
  const out = [
    base,
    '',
    ' ',
    ...PADS.flatMap((pad) => [pad + base, base + pad, pad + base + pad]),
    ...PADS.slice(0, 4).map((pad) => pad.repeat(3)),
    ...INSIDE.map((c) => base.slice(0, middle) + c + base.slice(middle)),
    ...[0, 1, max - 1, max, max + 1].map((n) => shaped(field, n)),
    ...[max - 1, max, max + 1].map((n) => shaped(field, n, ASTRAL)),
    ` ${shaped(field, max)} `, // over the limit before the trim, at it after
    ...BOUNDARIES[field],
    base + '\ud800', '\udc00' + base,
  ];
  const prng = createPrng(EDGE_SEED + TEXT_FIELDS.indexOf(field));
  const stems = ['', base, field === 'website' ? 'http://' : '', field === 'contactEmail' ? 'a@b.co' : ''];
  for (let i = 0; i < random; i += 1) {
    const stem = prng.pick(stems);
    const extra = Array.from({ length: prng.int(1, 6) }, () => prng.pick(RANDOM_ALPHABET)).join('');
    const at = prng.int(0, stem.length);
    out.push(stem.slice(0, at) + extra + stem.slice(at));
  }
  return [...new Set(out)];
}

/** For failure messages: the input escaped, and shortened. */
function describeInput(field: TextField, input: string): string {
  const text = JSON.stringify(input);
  return `${field} seed=${EDGE_SEED} input=${text.length > 80 ? `${text.slice(0, 60)}… (${[...input].length} characters)` : text}`;
}

const COLUMN: Readonly<Record<TextField, string>> = {
  legalName: "legal_name",
  address: "address",
  contactEmail: "contact_email",
  contactPhone: "contact_phone",
  website: "website",
};

describe("UC-06: accepts and refuses what the specification says", () => {
  it.each(TEXT_FIELDS)(
    "%s",
    async (field) => {
      const id = await company();
      const problems: string[] = [];
      for (const input of edgeInputs(field)) {
        const expected = verdict(field, input);
        const label = describeInput(field, input);
        const before = await snapshot(id);
        let outcome = "";
        const writes = await writesDuring(async () => {
          outcome = await call(userContext(id), { [field]: input }).then(
            () => "accepted",
            (error: Error) => error.name,
          );
        });
        if (outcome !== (expected.accepted ? "accepted" : "InvalidValueError")) problems.push(`${label}: ${outcome}`);
        if (outcome === "accepted") {
          const [row] = await owner<{ stored: string }>(
            `SELECT ${COLUMN[field]} AS stored FROM tenant.configurations WHERE company_id = $1`,
            [id],
          );
          if (row!.stored !== expected.stored) problems.push(`${label}: not stored trimmed`);
        } else if (writes.length > 0 || JSON.stringify(await snapshot(id)) !== JSON.stringify(before)) {
          problems.push(`${label}: the refused call wrote something`);
        }
      }
      expect(problems).toEqual([]);
    },
    120_000,
  );
});
