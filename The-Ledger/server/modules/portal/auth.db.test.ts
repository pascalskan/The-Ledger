import { createHash, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { statementsDuring } from "../../scripts/tenant-statement-spy";
import {
  buildRegistries,
  createApiApp,
  createLogger,
  createSystemContext,
  createTestPools,
  importAuthKeys,
  loadApiConfig,
  noProviderEmailTransport,
  readTestDatabaseInputs,
  seedCompanies,
  signPlatformToken,
  type AuthKeys,
  type OutgoingEmail,
  type TestPools,
} from "../../platform/testing/index";
import { createIdentityModule, SecretToken } from "../identity";
import { tenantModule } from "../tenant";
import { createPortalModule } from "./index";

// Phase 6a §4.2, §4.3 through the public routes, the platform's check and the database as
// ledger_app. Passwords are a fake engine's, which counts what it compares and can be held.

const ORIGIN = "http://localhost:5000";
const PASSWORD = "correct horse battery staple";
const NEXT_PASSWORD = "another long passphrase here";
const fakeHash = (password: string) => `$2b$12$${createHash("sha256").update(password).digest("hex").slice(0, 53)}`;

let pools: TestPools;
let auth: AuthKeys;
let app: ReturnType<typeof createApiApp>;
const sent: unknown[][] = [];
const logged: string[] = [];
const compared: string[] = [];
/** Run inside the next compare or hash, with no database lock held. */
let during: (() => Promise<unknown>) | undefined;
/** Given the next link's insert, to send when it chooses. */
let atLinkInsert: ((send: () => void) => void) | undefined;
let stopRecording: (() => void) | undefined;
let recording: Promise<unknown>;

async function pause(): Promise<void> {
  const work = during;
  during = undefined;
  await work?.();
}

beforeAll(async () => {
  pools = createTestPools();
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const config = loadApiConfig(
    {
      NODE_ENV: "test",
      LEDGER_APP_DATABASE_URL: readTestDatabaseInputs().appTestUrl,
      JWT_PRIVATE_KEY: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      JWT_PUBLIC_KEY: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
      PORTAL_JWT_SECRET: randomBytes(48).toString("base64"),
      APP_ORIGIN: ORIGIN,
      TWO_FACTOR_KEYS: `k1:${randomBytes(32).toString("base64")}`,
    },
    { appDir: os.tmpdir() },
  );
  if (config.mode !== "full") throw new Error("the API tests need full mode");
  auth = await importAuthKeys(config);
  const logger = createLogger({ service: "api", level: "debug", destination: { write: (line) => void logged.push(line) } });
  app = createApiApp({
    config,
    logger,
    db: pools.app,
    auth,
    registries: buildRegistries({
      modules: [createIdentityModule(), tenantModule, createPortalModule()],
      process: "api",
      pool: pools.app,
      logger,
      nodeEnv: "test",
      defaultLockTimeoutMs: 5000,
      tokenKeys: auth.platform,
      portalTokenKey: auth.portal,
      twoFactorKeys: config.twoFactorKeys,
      appOrigin: ORIGIN,
      emailTransport: noProviderEmailTransport,
      passwordEngine: {
        threads: 2,
        hashMs: 10,
        hash: async (password) => {
          await pause();
          return fakeHash(password);
        },
        compare: async (password, hash) => {
          compared.push(hash);
          await pause();
          return fakeHash(password) === hash;
        },
      },
    }),
  });
  recording = statementsDuring(
    pools.app,
    () => new Promise<void>((resolve) => (stopRecording = resolve)),
    (statement) => {
      sent.push(statement.values);
      const take = atLinkInsert;
      if (take !== undefined && /insert into "portal"\."password_tokens"/i.test(statement.text)) {
        atLinkInsert = undefined;
        take(() => statement.send());
        return true;
      }
      return false;
    },
  );
});
afterAll(async () => {
  stopRecording?.();
  await recording;
  await pools.end();
});

async function owner<T = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(text, values)).rows as T[]);
}
const seeded = (text: string, values: unknown[]) =>
  pools.owner.inTransaction(async (client) => {
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(text, values);
  });

/** Holds rows from an owner's transaction until `release` is called. */
async function hold(text: string, values: unknown[]) {
  let release!: () => void;
  const freed = new Promise<void>((resolve) => (release = resolve));
  let taken!: () => void;
  const locked = new Promise<void>((resolve) => (taken = resolve));
  const done = pools.owner.inTransaction(async (client) => {
    await client.query(text, values);
    taken();
    await freed;
  });
  await locked;
  return async () => {
    release();
    await done;
  };
}
const holdAccount = (accountId: string) =>
  hold("SELECT 1 FROM portal.accounts WHERE account_id = $1 FOR NO KEY UPDATE", [accountId]);

/** Resolves once `count` statements of the application wait for a lock. */
async function waiting(count: number): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    const [row] = await owner<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_stat_activity
       WHERE datname = current_database() AND usename IN ('ledger_app', 'ledger_worker') AND wait_event_type = 'Lock'`,
    );
    if (row!.n >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`${count} statements never waited`);
}

async function staff(companyId: string) {
  const userId = randomUUID();
  await owner(
    `INSERT INTO identity.users (company_id, user_id, display_name, status, activated_at)
     VALUES ($1, $2, 'Ada', 'active', now())`,
    [companyId, userId],
  );
  await owner("INSERT INTO identity.user_roles (company_id, user_id, role) VALUES ($1, $2, 'ceo')", [companyId, userId]);
  const sid = randomUUID();
  await owner(
    `INSERT INTO identity.sessions (session_id, company_id, user_id, tenant_lifecycle_version, absolute_expires_at)
     SELECT $1, $2, $3, lifecycle_version, now() + interval '1 hour' FROM tenant.companies WHERE company_id = $2`,
    [sid, companyId, userId],
  );
  const token = await signPlatformToken(
    { sub: userId, company_id: companyId, role: "ceo", email: "x@example.invalid", sid },
    auth.platform,
  );
  return { userId, token };
}

const address = () => `${randomUUID()}@example.com`;

/** A company, its client and that client's account, active with PASSWORD unless told otherwise. */
async function account(options: { invited?: boolean } = {}) {
  const companyId = randomUUID();
  await seedCompanies(pools.owner, companyId);
  // What the tenant read of a signed-in account needs.
  await owner("INSERT INTO tenant.configurations (company_id, legal_name, default_currency) VALUES ($1, 'Acme Ltd', 'GBP')", [companyId]);
  await owner(
    "INSERT INTO tenant.subscriptions (company_id, plan_id) SELECT $1, plan_id FROM tenant.plans WHERE code = 'standard'",
    [companyId],
  );
  const ceo = await staff(companyId);
  const clientId = randomUUID();
  await seeded("INSERT INTO operational.clients (company_id, client_id, name, created_by) VALUES ($1, $2, 'Acme', $3)", [
    companyId,
    clientId,
    ceo.userId,
  ]);
  const email = address();
  const command = async (path: string, body?: object) => {
    const request = supertest(app)
      .post(`/api/v1/client-portal/accounts${path}`)
      .set("Authorization", `Bearer ${ceo.token}`);
    const res = await (body === undefined ? request : request.send(body));
    expect([path, res.status < 300, res.body?.error]).toEqual([path, true, undefined]);
    return res.body.data;
  };
  const made = await command("", { clientId, email, contactName: "Bea", allSites: true });
  const accountId = made.accountId as string;
  if (!options.invited) {
    await seeded("UPDATE portal.accounts SET status = 'active' WHERE account_id = $1", [accountId]);
    await seeded("UPDATE portal.credentials SET password_hash = $2 WHERE account_id = $1", [accountId, fakeHash(PASSWORD)]);
  }
  return {
    companyId,
    clientId,
    accountId,
    email,
    async command(path: string, body?: object) {
      // The account's own invitation used up the address's link for the next five minutes.
      await seeded(
        "UPDATE portal.sign_in_attempts SET failure_count = 0, window_started_at = now() - interval '2 days', blocked_until = NULL WHERE address_hash = $1 AND purpose = 'invitation'",
        [createHash("sha256").update(email).digest()],
      );
      return command(`/${accountId}${path}`, body);
    },
    change: (body: object) =>
      supertest(app)
        .patch(`/api/v1/client-portal/accounts/${accountId}`)
        .set("Authorization", `Bearer ${ceo.token}`)
        .send(body)
        .expect(200),
  };
}
type Account = Awaited<ReturnType<typeof account>>;

const post = (path: string, body?: object, cookie?: string, origin: string | null = ORIGIN) => {
  const request = supertest(app).post(`/portal/v1/auth${path}`);
  if (origin !== null) request.set("Origin", origin);
  if (cookie !== undefined) request.set("Cookie", cookie);
  return body === undefined ? request : request.send(body);
};
const login = (email: string, password = PASSWORD) => post("/login", { email, password });

const cookieLine = (res: { headers: Record<string, unknown> }) =>
  (res.headers["set-cookie"] as string[] | undefined)?.[0];
const cookieOf = (res: { headers: Record<string, unknown> }) => cookieLine(res)!.split(";")[0]!;
const CLEARED = "ledger_portal_refresh=; Max-Age=0; Path=/portal/v1/auth/refresh; HttpOnly; Secure; SameSite=Strict";
const refresh = (cookie: string) => post("/refresh", undefined, cookie);
const code = (res: { status: number; body: { error?: { code?: string } } }) => [res.status, res.body?.error?.code];

/** Past the platform's check there is no such route: 404. Refused by the check: 401. */
const probe = async (accessToken: string) =>
  (await supertest(app).get("/portal/v1/auth/none").set("Authorization", `Bearer ${accessToken}`)).status;

async function signedIn(of: Account, password = PASSWORD) {
  const res = await login(of.email, password);
  expect([res.status, res.body.error]).toEqual([200, undefined]);
  expect(res.body).toEqual({ data: { accessToken: expect.any(String) } });
  return { token: res.body.data.accessToken as string, cookie: cookieOf(res) };
}

const liveSessions = async (of: Account) =>
  (
    await owner<{ n: number }>(
      "SELECT count(*)::int AS n FROM portal.sessions WHERE account_id = $1 AND revoked_at IS NULL",
      [of.accountId],
    )
  )[0]!.n;

/** A live link of the account, as the worker would have stored it. */
async function link(of: Account, purpose: "invitation" | "reset", forAddress = of.email) {
  const token = SecretToken.fromRandom(of.companyId, randomBytes(32));
  await seeded("UPDATE portal.password_tokens SET superseded_at = now() WHERE account_id = $1 AND used_at IS NULL AND superseded_at IS NULL", [of.accountId]);
  await seeded(
    `INSERT INTO portal.password_tokens (company_id, account_id, purpose, token_hash, address_hash, expires_at)
     VALUES ($1, $2, $3, $4, $5, now() + interval '1 hour')`,
    [
      of.companyId,
      of.accountId,
      purpose,
      createHash("sha256").update(token.randomBytes()).digest(),
      createHash("sha256").update(forAddress).digest(),
    ],
  );
  return token.reveal();
}
const setPassword = (token: string, password = NEXT_PASSWORD) => post("/password", { token, password });

const WRITTEN = ["client_portal_login", "client_portal_logout", "client_portal_password_set", "client_portal_sessions_ended", "ClientPortalLogin", "PortalPasswordLinkRequested"];
/** The writers' inserts of a company, by the values they send. */
const written = (companyId: string) =>
  sent
    .filter((values) => values.includes(companyId))
    .flatMap((values) => values.filter((value) => WRITTEN.includes(String(value))).map(String));

describe("sign-in", () => {
  it("answers a portal token and the cookie, stamps the account and records the login", async () => {
    const own = await account();
    const res = await login(own.email);
      expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: { accessToken: expect.any(String) } });
    expect(cookieLine(res)).toMatch(
      /^ledger_portal_refresh=[A-Za-z0-9._~-]+; Max-Age=60(4799|4800); Path=\/portal\/v1\/auth\/refresh; HttpOnly; Secure; SameSite=Strict$/,
    );
    expect(await probe(res.body.data.accessToken)).toBe(404);
    const [row] = await owner<{ last_login_at: Date | null }>(
      "SELECT last_login_at FROM portal.accounts WHERE account_id = $1",
      [own.accountId],
    );
    expect(row!.last_login_at).not.toBeNull();
    const after = written(own.companyId).filter((type) => type !== "PortalPasswordLinkRequested");
    expect(after).toEqual(["client_portal_login", "ClientPortalLogin"]);
  });

  it("gives one answer and one comparison to every failure, and names a suspended company after a right password", async () => {
    const invited = await account({ invited: true });
    const gone = await account();
    await gone.command("/deactivate");
    const off = await account();
    await owner("UPDATE operational.clients SET status = 'inactive' WHERE client_id = $1", [off.clientId]);
    const own = await account();
    const suspended = await account();
    await seeded("UPDATE tenant.companies SET status = 'suspended' WHERE company_id = $1", [suspended.companyId]);

    const before = compared.length;
    const answers = [
      await login(address()),
      await login(own.email, "a wrong password entirely"),
      await login(invited.email),
      await login(gone.email),
      await login(off.email),
      await login(suspended.email, "a wrong password entirely"),
      await login(own.email, "x".repeat(100)),
    ];
    for (const res of answers) {
      expect(res.status).toBe(401);
      expect(res.body.error).toEqual({ ...answers[0]!.body.error, requestId: res.body.error.requestId });
      expect(cookieLine(res)).toBeUndefined();
    }
    expect(answers[0]!.body.error.code).toBe("INVALID_CREDENTIALS");
    expect(compared.length - before).toBe(answers.length);
    // No hash of theirs was compared for the invited, deactivated or switched off account.
    const theirs = compared.slice(before);
    expect([theirs[2], theirs[3], theirs[4]]).not.toContain(fakeHash(PASSWORD));
    expect(code(await login(suspended.email))).toEqual([403, "TENANT_SUSPENDED"]);
  });

  it("blocks the address at five, the right password too, and keeps the count of a refusal", async () => {
    const own = await account();
    for (let guess = 0; guess < 5; guess += 1) expect((await login(own.email, "wrong guess here")).status).toBe(401);
    const blocked = await login(own.email);
    expect(code(blocked)).toEqual([429, "TOO_MANY_ATTEMPTS"]);
    expect(blocked.body.error.message).toBe("Too many attempts. Try again later.");
    expect(blocked.headers["retry-after"]).toBe("900");
    expect(await liveSessions(own)).toBe(0);
    expect(logged.join("")).toContain("portal_sign_in_blocked");
  });

  it("counts parallel guesses before the password work: five are compared", async () => {
    const own = await account();
    const before = compared.length;
    const answers = await Promise.all(Array.from({ length: 5 }, () => login(own.email, "wrong guess here")));
    const more = await login(own.email, "wrong guess here");
    expect(answers.map((res) => res.status)).toEqual([401, 401, 401, 401, 401]);
    expect(more.status).toBe(429);
    expect(compared.length - before).toBe(5);
  });

  it("takes a success back from the count", async () => {
    const own = await account();
    for (let guess = 0; guess < 4; guess += 1) await login(own.email, "wrong guess here");
    await signedIn(own);
    await signedIn(own);
  });

  it("needs the portal's own origin", async () => {
    const own = await account();
    expect((await post("/login", { email: own.email, password: PASSWORD }, undefined, null)).status).toBe(403);
    expect((await post("/refresh", undefined, undefined, "https://elsewhere.example")).status).toBe(403);
    expect((await post("/refresh/logout", undefined, undefined, null)).status).toBe(403);
    expect((await post("/password-reset", { email: own.email }, undefined, "https://elsewhere.example")).status).toBe(403);
    expect((await post("/password", { token: "a", password: PASSWORD }, undefined, "https://elsewhere.example")).status).toBe(403);
    expect(await liveSessions(own)).toBe(0);
  });

  it("refuses a field it does not know", async () => {
    const own = await account();
    expect((await post("/login", { email: own.email, password: PASSWORD, clientId: own.clientId })).status).toBe(400);
  });

  it("ends the session longest unrefreshed when a 21st starts", async () => {
    const own = await account();
    await seeded(
      `WITH made AS (
         INSERT INTO portal.sessions (company_id, account_id, absolute_expires_at, lifecycle_version, client_switch_offs)
         SELECT $1, $2, now() + interval '1 day', 1, 0 FROM generate_series(1, 20) RETURNING session_id
       ), numbered AS (SELECT session_id, row_number() OVER () AS n FROM made)
       INSERT INTO portal.refresh_tokens (company_id, session_id, token_hash, issued_at, expires_at)
       SELECT $1, session_id, sha256(convert_to(session_id::text, 'UTF8')), now() - (n || ' minutes')::interval,
              now() + interval '1 day' FROM numbered`,
      [own.companyId, own.accountId],
    );
    const [oldest] = await owner<{ session_id: string }>(
      `SELECT s.session_id FROM portal.sessions s JOIN portal.refresh_tokens t USING (session_id)
       WHERE s.account_id = $1 ORDER BY t.issued_at LIMIT 1`,
      [own.accountId],
    );
    await signedIn(own);
    expect(await liveSessions(own)).toBe(20);
    const [ended] = await owner("SELECT revoked_reason FROM portal.sessions WHERE session_id = $1", [oldest!.session_id]);
    expect(ended).toEqual({ revoked_reason: "session_limit" });
  });
});

describe("what commits while a password is compared", () => {
  it.each([
    ["a deactivation", (of: Account) => of.command("/deactivate")],
    ["a password reset by the CEO", (of: Account) => of.command("/reset-password")],
    ["a client switched off", (of: Account) => owner("UPDATE operational.clients SET status = 'inactive' WHERE client_id = $1", [of.clientId])],
  ] as [string, (of: Account) => Promise<unknown>][])("%s leaves no session", async (_, change) => {
    const own = await account();
    during = () => change(own);
    const res = await login(own.email);
    expect(code(res)).toEqual([401, "INVALID_CREDENTIALS"]);
    expect(cookieLine(res)).toBeUndefined();
    expect(await liveSessions(own)).toBe(0);
  });

  // The account stays active, so only the hash read again under the lock tells.
  it("a new password set by a link leaves the old one with no session", async () => {
    const own = await account();
    const token = await link(own, "reset");
    during = async () => expect((await setPassword(token)).status).toBe(204);
    expect(code(await login(own.email))).toEqual([401, "INVALID_CREDENTIALS"]);
    expect(await liveSessions(own)).toBe(0);
  });

  it("an address change leaves no session", async () => {
    const own = await account();
    during = () => own.change({ email: address() });
    expect(code(await login(own.email))).toEqual([401, "INVALID_CREDENTIALS"]);
    expect(await liveSessions(own)).toBe(0);
  });
});

describe("the account's row puts sign-in and a command in one order", () => {
  it.each([["/deactivate"], ["/reset-password"]])("%s first: the waiting sign-in is refused", async (path) => {
    const own = await account();
    const release = await holdAccount(own.accountId);
    const command = own.command(path).then(() => undefined);
    await waiting(1);
    const signingIn = login(own.email).then((res) => res);
    await waiting(2);
    await release();
    await command;
    expect(code(await signingIn)).toEqual([401, "INVALID_CREDENTIALS"]);
    expect(await liveSessions(own)).toBe(0);
  });

  it("sign-in first: end sessions that waits for it ends its session", async () => {
    const own = await account();
    const release = await holdAccount(own.accountId);
    const signingIn = login(own.email).then((res) => res);
    await waiting(1);
    const command = own.command("/end-sessions").then(() => undefined);
    await waiting(2);
    await release();
    await command;
    const res = await signingIn;
    expect(res.status).toBe(200);
    expect(await probe(res.body.data.accessToken)).toBe(401);
    expect((await refresh(cookieOf(res))).status).toBe(401);
  });

  it("a client switched off and on while a sign-in is held: the session never works", async () => {
    const own = await account();
    const hash = createHash("sha256").update(own.email).digest();
    let release!: () => Promise<void>;
    during = async () => {
      release = await hold("SELECT 1 FROM portal.sign_in_attempts WHERE address_hash = $1 FOR UPDATE", [hash]);
    };
    const signingIn = login(own.email).then((res) => res);
    // The sign-in has read the client and waits to take its attempt back.
    await waiting(1);
    for (const status of ["inactive", "active"]) {
      await owner("UPDATE operational.clients SET status = $2 WHERE client_id = $1", [own.clientId, status]);
    }
    await release();
    const res = await signingIn;
    expect(res.status).toBe(200);
    expect(await probe(res.body.data.accessToken)).toBe(401);
    expect((await refresh(cookieOf(res))).status).toBe(401);
    // The password itself works again.
    await signedIn(own);
  });
});

describe("the platform's check of a portal token", () => {
  it.each([
    ["the account is deactivated", (of: Account) => of.command("/deactivate")],
    ["the sessions are ended", (of: Account) => of.command("/end-sessions")],
    ["the password is reset", (of: Account) => of.command("/reset-password")],
    ["the address is changed", (of: Account) => of.change({ email: address() })],
    ["the client is inactive", (of: Account) => owner("UPDATE operational.clients SET status = 'inactive' WHERE client_id = $1", [of.clientId])],
    ["the session has expired", (of: Account) => seeded("UPDATE portal.sessions SET absolute_expires_at = now() - interval '1 second' WHERE account_id = $1", [of.accountId])],
    ["the company is suspended", (of: Account) => seeded("UPDATE tenant.companies SET status = 'suspended' WHERE company_id = $1", [of.companyId])],
  ] as [string, (of: Account) => Promise<unknown>][])("refuses the token and the cookie once %s", async (name, change) => {
    const own = await account();
    const { token, cookie } = await signedIn(own);
    expect(await probe(token)).toBe(404);
    await change(own);
    // The company's standing is cached for a moment by the platform; its own tests cover that.
    if (name !== "the company is suspended") expect(await probe(token)).toBe(401);
    const res = await refresh(cookie);
    expect(code(res)).toEqual(name === "the company is suspended" ? [403, "TENANT_SUSPENDED"] : [401, "UNAUTHENTICATED"]);
    expect(cookieLine(res)).toBe(CLEARED);
  });
});

it("keeps a session dead after its company was suspended and reactivated", async () => {
  const own = await account();
  const { cookie } = await signedIn(own);
  await seeded("UPDATE tenant.companies SET lifecycle_version = lifecycle_version + 1 WHERE company_id = $1", [own.companyId]);
  expect(code(await refresh(cookie))).toEqual([401, "UNAUTHENTICATED"]);
});

describe("refresh and sign-out", () => {
  it("rotates once, and a token used again after its grace ends the session", async () => {
    const own = await account();
    const first = await signedIn(own);
    const second = await refresh(first.cookie);
    expect(second.status).toBe(200);
    expect(second.body).toEqual({ data: { accessToken: expect.any(String) } });
    expect(cookieOf(second)).not.toBe(first.cookie);
    expect(await probe(second.body.data.accessToken)).toBe(404);

    const soon = await refresh(first.cookie);
    expect(code(soon)).toEqual([409, "REFRESH_SUPERSEDED"]);
    expect(cookieLine(soon)).toBeUndefined();

    await seeded("UPDATE portal.refresh_tokens SET rotated_at = now() - interval '1 minute' WHERE rotated_at IS NOT NULL AND company_id = $1", [own.companyId]);
    const reused = await refresh(first.cookie);
    expect(code(reused)).toEqual([401, "UNAUTHENTICATED"]);
    expect(cookieLine(reused)).toBe(CLEARED);
    expect(await probe(second.body.data.accessToken)).toBe(401);
    expect((await refresh(cookieOf(second))).status).toBe(401);
    expect(written(own.companyId)).toContain("client_portal_sessions_ended");
    expect(logged.join("")).toContain("portal_refresh_token_reused");
  });

  it("two tabs at once: one gets the new token and nothing is revoked", async () => {
    const own = await account();
    const { cookie } = await signedIn(own);
    const release = await holdAccount(own.accountId);
    const both = [refresh(cookie).then((res) => res), refresh(cookie).then((res) => res)];
    await waiting(2);
    await release();
    const answers = await Promise.all(both);
    expect(answers.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(await liveSessions(own)).toBe(1);
  });

  it("a refresh that waits for a deactivation issues nothing", async () => {
    const own = await account();
    const { cookie } = await signedIn(own);
    const release = await holdAccount(own.accountId);
    const command = own.command("/deactivate").then(() => undefined);
    await waiting(1);
    const refreshing = refresh(cookie).then((res) => res);
    await waiting(2);
    await release();
    await command;
    expect(code(await refreshing)).toEqual([401, "UNAUTHENTICATED"]);
    const [row] = await owner<{ n: number }>("SELECT count(*)::int AS n FROM portal.refresh_tokens WHERE company_id = $1", [own.companyId]);
    expect(row!.n).toBe(1);
  });

  it("a refused query or body costs the session nothing, and an empty body is no body", async () => {
    const own = await account();
    const { cookie } = await signedIn(own);
    for (const res of [
      await post("/refresh?x=1", undefined, cookie),
      await post("/refresh", { x: 1 }, cookie),
      await post("/refresh/logout?x=1", undefined, cookie),
      await post("/refresh/logout", { x: 1 }, cookie),
    ]) {
      expect([...code(res), cookieLine(res)]).toEqual([400, "VALIDATION_ERROR", undefined]);
    }
    expect(await liveSessions(own)).toBe(1);
    const rotated = await post("/refresh", {}, cookie);
    expect(rotated.status).toBe(200);
    expect((await post("/refresh/logout", {}, cookieOf(rotated))).status).toBe(204);
  });

  it("clears the cookie of a request with none", async () => {
    const res = await post("/refresh");
    expect([res.status, cookieLine(res)]).toEqual([401, CLEARED]);
  });

  it("signs out: the session and its tokens are dead, and the answer is the same whatever the cookie", async () => {
    const own = await account();
    const { token, cookie } = await signedIn(own);
    const out = await post("/refresh/logout", undefined, cookie);
    expect([out.status, cookieLine(out)]).toEqual([204, CLEARED]);
    expect(await probe(token)).toBe(401);
    expect((await refresh(cookie)).status).toBe(401);
    expect(written(own.companyId).filter((type) => type === "client_portal_logout")).toHaveLength(1);
    expect((await post("/refresh/logout", undefined, cookie)).status).toBe(204);
    expect((await post("/refresh/logout", undefined, "ledger_portal_refresh=nonsense")).status).toBe(204);
    expect(written(own.companyId).filter((type) => type === "client_portal_logout")).toHaveLength(1);
  });
});

describe("a forgotten password", () => {
  it("answers 202 with nothing whatever the address, and asks for a link only for an account that may have one", async () => {
    const own = await account();
    const gone = await account();
    await gone.command("/deactivate");
    const off = await account();
    await owner("UPDATE operational.clients SET status = 'inactive' WHERE client_id = $1", [off.clientId]);
    const asked = (of: Account) => written(of.companyId).filter((type) => type === "PortalPasswordLinkRequested").length;
    const before = [own, gone, off].map(asked);
    for (const email of [own.email, gone.email, off.email, address(), own.email]) {
      const res = await post("/password-reset", { email });
      expect([res.status, res.text]).toEqual([202, ""]);
    }
    // The second request for one address within five minutes asks for nothing.
    expect([own, gone, off].map((of, i) => asked(of) - before[i]!)).toEqual([1, 0, 0]);
    for (const email of [own.email, gone.email, off.email]) expect(logged.join("")).not.toContain(email);
  });
});

describe("setting a password with a link", () => {
  it("activates an invited account, ends sessions and links and signs nobody in", async () => {
    const own = await account({ invited: true });
    const token = await link(own, "invitation");
    const res = await setPassword(token);
    expect([res.status, res.text, cookieLine(res)]).toEqual([204, "", undefined]);
    const [row] = await owner("SELECT status FROM portal.accounts WHERE account_id = $1", [own.accountId]);
    expect(row).toEqual({ status: "active" });
    expect(await liveSessions(own)).toBe(0);
    await signedIn(own, NEXT_PASSWORD);
    expect(written(own.companyId)).toContain("client_portal_password_set");
    expect(code(await setPassword(token))).toEqual([400, "INVALID_LINK"]);
  });

  it("ends the other sessions of an account and ends a block on its address", async () => {
    const own = await account();
    const { token: access, cookie } = await signedIn(own);
    for (let guess = 0; guess < 5; guess += 1) await login(own.email, "wrong guess here");
    expect((await setPassword(await link(own, "reset"))).status).toBe(204);
    expect(await probe(access)).toBe(401);
    expect((await refresh(cookie)).status).toBe(401);
    expect((await login(own.email)).status).toBe(401);
    await signedIn(own, NEXT_PASSWORD);
  });

  it("leaves the link usable when the password is refused for its form", async () => {
    const own = await account();
    const token = await link(own, "reset");
    expect((await setPassword(token, "short")).status).toBe(400);
    expect((await setPassword(token)).status).toBe(204);
  });

  it.each([
    ["has expired", "reset", (of: Account) => seeded("UPDATE portal.password_tokens SET expires_at = now() - interval '1 second' WHERE account_id = $1", [of.accountId])],
    ["was made for another address", "reset", (of: Account) => seeded("UPDATE portal.accounts SET email = $2 WHERE account_id = $1", [of.accountId, address()])],
    ["is for a client now inactive", "reset", (of: Account) => owner("UPDATE operational.clients SET status = 'inactive' WHERE client_id = $1", [of.clientId])],
    ["is for a deactivated account", "reset", (of: Account) => seeded("UPDATE portal.accounts SET status = 'deactivated', deactivated_at = now(), deactivated_by = $2 WHERE account_id = $1", [of.accountId, randomUUID()])],
    ["is an invitation and the account has a password", "invitation", async () => undefined],
    ["is a reset and the account is invited", "reset", (of: Account) => seeded("UPDATE portal.accounts SET status = 'invited' WHERE account_id = $1", [of.accountId])],
  ] as [string, "reset" | "invitation", (of: Account) => Promise<unknown>][])("refuses a link that %s", async (_, purpose, change) => {
    const own = await account();
    const token = await link(own, purpose);
    await change(own);
    expect(code(await setPassword(token))).toEqual([400, "INVALID_LINK"]);
    const [row] = await owner("SELECT password_hash FROM portal.credentials WHERE account_id = $1", [own.accountId]);
    expect(row).toEqual({ password_hash: fakeHash(PASSWORD) });
  });

  it("works with the link the worker sends", async () => {
    const own = await account({ invited: true });
    const mail: OutgoingEmail[] = [];
    const worker = buildRegistries({
      modules: [createIdentityModule(), tenantModule, createPortalModule()],
      process: "worker",
      pool: pools.worker,
      logger: createLogger({ service: "worker", level: "fatal" }),
      nodeEnv: "test",
      defaultLockTimeoutMs: 5000,
      appOrigin: ORIGIN,
      emailTransport: { send: async (message) => void mail.push(message) },
    });
    const found = worker.subscribers
      .subscribersFor("PortalPasswordLinkRequested")
      .find(({ module }) => module === "portal")!;
    await worker.runner.run("portal", createSystemContext(own.companyId, "outbox-worker"), (uow) =>
      found.subscriber.handle(
        {
          eventId: randomUUID(),
          eventType: "PortalPasswordLinkRequested",
          eventVersion: "1",
          occurredAt: new Date().toISOString(),
          companyId: uow.context.companyId,
          actorId: null,
          sourceObjectId: own.accountId,
          sourceObjectType: "PortalAccount",
          jobId: null,
          payload: { accountId: own.accountId, purpose: "invitation" },
        },
        uow,
      ),
    );
    const token = /#token=([A-Za-z0-9._~-]+)/.exec(JSON.stringify(mail))![1]!;
    expect((await setPassword(token)).status).toBe(204);
    await signedIn(own, NEXT_PASSWORD);
  });

  it("names a suspended company and leaves the link", async () => {
    const own = await account();
    const token = await link(own, "reset");
    await seeded("UPDATE tenant.companies SET status = 'suspended' WHERE company_id = $1", [own.companyId]);
    expect(code(await setPassword(token))).toEqual([403, "TENANT_SUSPENDED"]);
    const [row] = await owner("SELECT used_at FROM portal.password_tokens WHERE account_id = $1 AND superseded_at IS NULL", [own.accountId]);
    expect(row).toEqual({ used_at: null });
  });

  it("refuses text that is no link", async () => {
    expect(code(await setPassword("nonsense"))).toEqual([400, "INVALID_LINK"]);
  });

  it.each([
    ["the account is deactivated", (of: Account) => of.command("/deactivate")],
    ["the CEO resets the password", (of: Account) => of.command("/reset-password")],
    ["the client is switched off", (of: Account) => owner("UPDATE operational.clients SET status = 'inactive' WHERE client_id = $1", [of.clientId])],
  ] as [string, (of: Account) => Promise<unknown>][])("leaves no password if %s while it is hashed", async (_, change) => {
    const own = await account();
    const token = await link(own, "reset");
    during = () => change(own);
    expect(code(await setPassword(token))).toEqual([400, "INVALID_LINK"]);
    const [row] = await owner<{ password_hash: string | null }>("SELECT password_hash FROM portal.credentials WHERE account_id = $1", [own.accountId]);
    expect(row!.password_hash).not.toBe(fakeHash(NEXT_PASSWORD));
  });

  it("is used once by two requests at the same moment", async () => {
    const own = await account();
    const token = await link(own, "reset");
    const release = await holdAccount(own.accountId);
    const both = [setPassword(token).then((res) => res), setPassword(token, "a third long passphrase").then((res) => res)];
    await waiting(2);
    await release();
    const answers = await Promise.all(both);
    expect(answers.map((res) => res.status).sort()).toEqual([204, 400]);
    const uses = written(own.companyId).filter((type) => type === "client_portal_password_set");
    expect(uses).toHaveLength(1);
  });
});

it("writes no address, password or token in a log line, an audit entry or an event", async () => {
  const own = await account();
  const { cookie } = await signedIn(own);
  await refresh(cookie);
  await post("/password-reset", { email: own.email });
  const writers = sent.filter((values) => values.some((value) => WRITTEN.includes(String(value))));
  const text = logged.join("") + JSON.stringify(writers);
  for (const secret of [own.email, PASSWORD, NEXT_PASSWORD, cookie.split("=")[1]!]) expect(text).not.toContain(secret);
});

describe("the counter and the clocks of a session", () => {
  const wrong = (email: string) => login(email, "wrong guess here");
  const counter = async (email: string) =>
    (
      await owner<{ failure_count: number }>(
        "SELECT failure_count FROM portal.sign_in_attempts WHERE address_hash = $1 AND purpose = 'sign_in'",
        [createHash("sha256").update(email).digest()],
      )
    )[0]!.failure_count;

  it("counts the normalised address", async () => {
    const own = await account();
    const forms = [own.email, own.email.toUpperCase(), ` ${own.email}`, `${own.email} `, ` ${own.email.toUpperCase()} `];
    for (const form of forms) expect((await wrong(form)).status).toBe(401);
    expect((await login(own.email)).status).toBe(429);
  });

  it("counts and blocks an unknown address as a known one", async () => {
    const own = await account();
    const answers = async (email: string) => {
      const all = [];
      for (let guess = 0; guess < 6; guess += 1) {
        const res = await wrong(email);
        all.push([res.status, res.body.error.code, res.body.error.message, res.headers["retry-after"]]);
      }
      return all;
    };
    expect(await answers(address())).toEqual(await answers(own.email));
  });

  it("takes one back for a success and keeps the rest of the count", async () => {
    const own = await account();
    for (let guess = 0; guess < 4; guess += 1) await wrong(own.email);
    await signedIn(own);
    expect((await wrong(own.email)).status).toBe(401);
    expect((await login(own.email)).status).toBe(429);
  });

  it("takes nothing back from a window that started during the comparison", async () => {
    const own = await account();
    await wrong(own.email);
    during = () =>
      owner(
        "UPDATE portal.sign_in_attempts SET failure_count = 3, window_started_at = now() - interval '1 second' WHERE address_hash = $1",
        [createHash("sha256").update(own.email).digest()],
      );
    await signedIn(own);
    expect(await counter(own.email)).toBe(3);
  });

  it("compares once when several guesses arrive with four counted", async () => {
    const own = await account();
    for (let guess = 0; guess < 4; guess += 1) await wrong(own.email);
    const before = compared.length;
    const answers = await Promise.all(Array.from({ length: 5 }, () => wrong(own.email)));
    expect(answers.map((res) => res.status).sort()).toEqual([401, 429, 429, 429, 429]);
    expect(compared.length - before).toBe(1);
  });

  it("gives a session 30 days", async () => {
    const own = await account();
    await signedIn(own);
    const [row] = await owner<{ days: string }>(
      "SELECT extract(epoch FROM absolute_expires_at - clock_timestamp()) / 86400 AS days FROM portal.sessions WHERE account_id = $1",
      [own.accountId],
    );
    expect(Number(row!.days)).toBeGreaterThan(29.99);
    expect(Number(row!.days)).toBeLessThanOrEqual(30);
  });

  it("refuses a refresh token past its own expiry in a session that lives", async () => {
    const own = await account();
    const { cookie } = await signedIn(own);
    await seeded(
      "UPDATE portal.refresh_tokens SET issued_at = now() - interval '8 days', expires_at = now() - interval '1 second' WHERE company_id = $1",
      [own.companyId],
    );
    expect(await liveSessions(own)).toBe(1);
    expect(code(await refresh(cookie))).toEqual([401, "UNAUTHENTICATED"]);
  });

  it("signs out with a cookie already rotated", async () => {
    const own = await account();
    const first = await signedIn(own);
    const second = await refresh(first.cookie);
    expect(second.status).toBe(200);
    expect((await post("/refresh/logout", undefined, first.cookie)).status).toBe(204);
    expect(await liveSessions(own)).toBe(0);
    expect((await refresh(cookieOf(second))).status).toBe(401);
  });
});

const liveLinks = async (of: Account) =>
  (
    await owner<{ n: number }>(
      "SELECT count(*)::int AS n FROM portal.password_tokens WHERE account_id = $1 AND used_at IS NULL AND superseded_at IS NULL",
      [of.accountId],
    )
  )[0]!.n;

it("leaves no link alive when a reset arrives while the worker stores one", async () => {
  const own = await account({ invited: true });
  const worker = buildRegistries({
    modules: [createIdentityModule(), tenantModule, createPortalModule()],
    process: "worker",
    pool: pools.worker,
    logger: createLogger({ service: "worker", level: "fatal" }),
    nodeEnv: "test",
    defaultLockTimeoutMs: 5000,
    appOrigin: ORIGIN,
    emailTransport: { send: async () => undefined },
  });
  const { subscriber } = worker.subscribers.subscribersFor("PortalPasswordLinkRequested").find(({ module }) => module === "portal")!;
  // The worker stops at its own link's insert: after its last read, with no link of the account live,
  // so that only the lock keeps the reset from running through before it.
  const stopped = new Promise<() => void>((resolve) => (atLinkInsert = resolve));
  const delivering = worker.runner.run("portal", createSystemContext(own.companyId, "outbox-worker"), (uow) =>
    subscriber.handle(
      {
        eventId: randomUUID(),
        eventType: "PortalPasswordLinkRequested",
        eventVersion: "1",
        occurredAt: new Date().toISOString(),
        companyId: uow.context.companyId,
        actorId: null,
        sourceObjectId: own.accountId,
        sourceObjectType: "PortalAccount",
        jobId: null,
        payload: { accountId: own.accountId, purpose: "invitation" },
      },
      uow,
    ),
  );
  const send = await stopped;
  const resetting = own.command("/reset-password").then(() => undefined);
  // It waits for the worker; were it not held, it would be done here.
  await Promise.race([resetting, waiting(1)]);
  send();
  await Promise.all([delivering, resetting]);
  expect(await liveLinks(own)).toBe(0);
});

it("changes nothing for an address change over the new address's limit, and says so", async () => {
  const own = await account();
  const [first, second] = [address(), address()];
  await own.change({ email: first });
  await own.change({ email: second });
  const ceo = await staff(own.companyId);
  const res = await supertest(app)
    .patch(`/api/v1/client-portal/accounts/${own.accountId}`)
    .set("Authorization", `Bearer ${ceo.token}`)
    .send({ email: first });
  expect(code(res)).toEqual([429, "TOO_MANY_ATTEMPTS"]);
  expect(res.body.error.message).toContain("nothing was changed");
  const [row] = await owner("SELECT email FROM portal.accounts WHERE account_id = $1", [own.accountId]);
  expect(row).toEqual({ email: second });
});

describe("a reset over the link limit", () => {
  it("ends the access, asks for no link and says so", async () => {
    const own = await account({ invited: true });
    await seeded("UPDATE portal.accounts SET status = 'active' WHERE account_id = $1", [own.accountId]);
    await seeded("UPDATE portal.credentials SET password_hash = $2 WHERE account_id = $1", [own.accountId, fakeHash(PASSWORD)]);
    const { token } = await signedIn(own);
    const links = () => written(own.companyId).filter((type) => type === "PortalPasswordLinkRequested").length;
    const before = links();
    const earlier = await link(own, "reset");
    // The invitation of a moment ago has used the address's link for five minutes.
    const ceo = await staff(own.companyId);
    const res = await supertest(app)
      .post(`/api/v1/client-portal/accounts/${own.accountId}/reset-password`)
      .set("Authorization", `Bearer ${ceo.token}`);
    expect(code(res)).toEqual([429, "TOO_MANY_ATTEMPTS"]);
    expect(res.body.error.message).toContain("password was cleared");
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
    expect(links()).toBe(before);
    expect(await liveLinks(own)).toBe(0);
    expect(code(await setPassword(earlier))).toEqual([400, "INVALID_LINK"]);
    expect(await liveSessions(own)).toBe(0);
    expect(await probe(token)).toBe(401);
    expect((await login(own.email)).status).toBe(401);
    const [row] = await owner(
      "SELECT a.status, c.password_hash FROM portal.accounts a JOIN portal.credentials c USING (account_id) WHERE account_id = $1",
      [own.accountId],
    );
    expect(row).toEqual({ status: "invited", password_hash: null });
    expect(sent.some((values) => values.includes(own.accountId) && JSON.stringify(values).includes('linkRequested\\":false'))).toBe(true);
  });
});

it("writes the account when a password is set, so a link being sent is not stored", async () => {
  const own = await account();
  const stamp = async () =>
    (await owner<{ at: string }>("SELECT updated_at::text AS at FROM portal.accounts WHERE account_id = $1", [own.accountId]))[0]!.at;
  const before = await stamp();
  expect((await setPassword(await link(own, "reset"))).status).toBe(204);
  expect(await stamp()).not.toBe(before);
});
