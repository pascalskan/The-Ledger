import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import express from "express";
import { SignJWT } from "jose";
import request from "supertest";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { UnauthenticatedError } from "../errors/app-error";
import { createErrorHandler } from "../errors/error-handler";
import { createPortalRequestLimit } from "../http/portal-request-limit";
import { requestId } from "../http/request-id";
import { requestLogger } from "../http/request-logger";
import { createLogger } from "../logging/logger";
import { createTenantStatusCheck } from "../tenant-status/tenant-status-check";
import { signPlatformToken, signPortalToken } from "./jwt";
import { importAuthKeys, type AuthKeys } from "./keys";
import { createPortalAuthorityCheck } from "./portal-authority-check";
import { EXPIRED, NOT_AUTHENTICATED } from "./refusals";
import { createPlatformAuth, createPortalAuth } from "./tenant-context";
import { createUserAuthorityCheck } from "./user-authority-check";

// Which check of the token middleware refused, on the request's log line and nowhere else.

const MARK = "MARKER-7d41c2";
const email = `${MARK}@example.test`;
const [company, user, account, client, sid] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
const portalSecret = randomBytes(48);
let auth: AuthKeys;

beforeAll(async () => {
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  auth = await importAuthKeys({
    jwt: {
      privateKeyPem: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      publicKeyPem: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
    },
    portalSecret,
  });
});
afterEach(() => void vi.restoreAllMocks());

const staffToken = () => signPlatformToken({ sub: user, company_id: company, role: "pm", email, sid }, auth.platform);
const clientToken = () =>
  signPortalToken({ sub: account, company_id: company, client_id: client, role: "client", sid }, auth.portal);

/** A staff token with one thing wrong, signed with the right key. */
function crafted({ claims = {}, iat = 0, life = 900, audience = "ledger-platform" as string | string[] } = {}) {
  const at = Math.floor(Date.now() / 1000) + iat;
  return new SignJWT({ company_id: company, role: "pm", email, sid, ...claims })
    .setProtectedHeader({ alg: "ES256" })
    .setSubject(user)
    .setIssuer("the-ledger")
    .setAudience(audience)
    .setIssuedAt(at)
    .setExpirationTime(at + life)
    .sign(auth.platform.privateKey);
}

interface World {
  company?: { status: "active"; lifecycleVersion: number } | null;
  staff?: object | null;
  portal?: object | null;
  keys?: AuthKeys;
}
const session = { live: true, tenantLifecycleVersion: 3 };
const person = { status: "active", role: "pm", session };
const accountNow = { clientId: client, session };

async function send(surface: "api" | "portal", header: string | undefined, world: World = {}) {
  const lines: string[] = [];
  const logger = createLogger({ service: "api", level: "debug", destination: { write: (l: string) => void lines.push(l) } });
  const checkTenant = createTenantStatusCheck({
    get: async () => (world.company === undefined ? { status: "active", lifecycleVersion: 3 } : world.company),
  });
  const answer = surface === "api" ? world.staff : world.portal;
  const registries = {
    runner: { run: async () => (answer === undefined ? (surface === "api" ? person : accountNow) : answer) },
    platformPorts: { userAuthority: () => ({}), portalAuthority: () => ({}) },
  } as never;
  const keys = world.keys ?? auth;
  const app = express();
  app.use(requestId, requestLogger(logger));
  app.use(
    "/api/v1",
    createPlatformAuth(keys, checkTenant, createUserAuthorityCheck(registries)),
  );
  app.use(
    "/portal/v1",
    createPortalAuth(keys, checkTenant, createPortalAuthorityCheck(registries), createPortalRequestLimit()),
  );
  app.use((_req: express.Request, res: express.Response) => void res.json({ ok: true }));
  app.use(createErrorHandler(logger));
  const sent = request(app).get(surface === "api" ? "/api/v1/x" : "/portal/v1/x");
  const res = await (header === undefined ? sent : sent.set("Authorization", header));
  const records = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { res, lines, line: records.find((r) => r.message === "request")! };
}

/** The answer as the error handler gives it for the error alone, which carries no reason. */
async function without(error: Error) {
  const app = express();
  app.use(() => {
    throw error;
  });
  app.use(createErrorHandler(createLogger({ service: "api", level: "fatal" })));
  return request(app).get("/");
}
const ANSWERS = {
  none: () => new UnauthenticatedError(NOT_AUTHENTICATED),
  invalid: () => new UnauthenticatedError(NOT_AUTHENTICATED, { invalidToken: true }),
  expired: () => new UnauthenticatedError(EXPIRED, { code: "TOKEN_EXPIRED" }),
};
const same = (body: string) => body.replace(/"requestId":"[^"]*"/, "");

interface Case {
  readonly reason: string;
  readonly answer: keyof typeof ANSWERS;
  readonly surface?: "portal";
  readonly header?: () => Promise<string | undefined>;
  readonly world?: World;
}
const bearer = (token: string) => `Bearer ${token}`;
const of = (make: () => Promise<string>) => async () => bearer(await make());
const other = { live: false, tenantLifecycleVersion: 3 };
const old = { live: true, tenantLifecycleVersion: 2 };

const CASES: readonly Case[] = [
  { reason: "no_token", answer: "none", header: async () => undefined },
  { reason: "authorization_malformed", answer: "none", header: async () => `bearer ${await staffToken()}` },
  { reason: "token_expired", answer: "expired", header: of(() => crafted({ iat: -1000 })) },
  {
    reason: "token_invalid:ERR_JWS_SIGNATURE_VERIFICATION_FAILED",
    answer: "invalid",
    header: of(async () => `${(await staffToken()).slice(0, -86)}${"A".repeat(86)}`),
  },
  { reason: "token_invalid:ERR_JWT_CLAIM_VALIDATION_FAILED", answer: "invalid", header: of(() => crafted({ audience: "x" })) },
  { reason: "token_invalid:ERR_JWS_INVALID", answer: "invalid", header: async () => "Bearer aaaa.bbbb.cccc" },
  { reason: "token_invalid:issued_ahead", answer: "invalid", header: of(() => crafted({ iat: 600 })) },
  { reason: "token_invalid:timing", answer: "invalid", header: of(() => crafted({ life: 901 })) },
  { reason: "token_invalid:registered_claims", answer: "invalid", header: of(() => crafted({ audience: ["ledger-platform"] })) },
  { reason: "token_invalid:claims", answer: "invalid", header: of(() => crafted({ claims: { role: MARK } })) },
  { reason: "unknown_company", answer: "invalid", world: { company: null } },
  { reason: "user_missing_or_inactive", answer: "invalid", world: { staff: null } },
  { reason: "user_missing_or_inactive", answer: "invalid", world: { staff: { ...person, status: "inactive" } } },
  { reason: "session_missing", answer: "invalid", world: { staff: { ...person, session: null } } },
  { reason: "session_not_live", answer: "invalid", world: { staff: { ...person, session: other } } },
  { reason: "older_than_suspension", answer: "invalid", world: { staff: { ...person, session: old } } },
  { reason: "role_changed", answer: "expired", world: { staff: { ...person, role: "ceo" } } },
  { reason: "portal_account_unknown", answer: "invalid", surface: "portal", world: { portal: null } },
  { reason: "portal_client_mismatch", answer: "invalid", surface: "portal", world: { portal: { ...accountNow, clientId: user } } },
  { reason: "session_missing", answer: "invalid", surface: "portal", world: { portal: { ...accountNow, session: null } } },
  { reason: "session_not_live", answer: "invalid", surface: "portal", world: { portal: { ...accountNow, session: other } } },
  { reason: "older_than_suspension", answer: "invalid", surface: "portal", world: { portal: { ...accountNow, session: old } } },
];

/** No part of the token, nor any claim's value that is not already the log's own, is in any line. */
function expectNothingOfTheToken(lines: readonly string[], header: string | undefined) {
  const all = lines.join("");
  for (const part of header?.split(" ")[1]?.split(".") ?? []) expect(all).not.toContain(part);
  for (const value of [email, MARK, client, sid]) expect(all).not.toContain(value);
}

describe("the reason of a 401, on the request's log line", () => {
  it.each(CASES)("$reason", async ({ reason, answer, surface = "api", header, world }) => {
    const value = header ? await header() : bearer(await (surface === "api" ? staffToken() : clientToken()));
    const { res, lines, line } = await send(surface as "api" | "portal", value, world);
    expect(line.authRefusal).toBe(reason);
    expectNothingOfTheToken(lines, value);
    const reference = await without(ANSWERS[answer]());
    expect([res.status, res.headers["www-authenticate"], same(res.text)]).toEqual([
      401,
      reference.headers["www-authenticate"],
      same(reference.text),
    ]);
    expect(res.text).not.toContain(reason);
  });

  it("is on no line of a request that passes", async () => {
    const { res, lines } = await send("api", bearer(await staffToken()));
    expect(res.status).toBe(200);
    expect(lines.join("")).not.toContain("authRefusal");
  });
});

describe("a fault of ours while a token is checked", () => {
  const expectBusy = async (surface: "api" | "portal", fault: string, world?: World) => {
    const value = bearer(await (surface === "api" ? staffToken() : clientToken()));
    const { res, lines, line } = await send(surface, value, world);
    expect([res.status, res.body.error.code, res.headers["retry-after"]]).toEqual([503, "SERVICE_BUSY", "5"]);
    expect(line.authRefusal).toBe(`token_check_failed:${fault}`);
    expect(res.text).not.toContain(fault);
    expectNothingOfTheToken(lines, value);
  };

  it.each(["api", "portal"] as const)("%s: a signature check that throws is 503, not a bad token", async (surface) => {
    vi.spyOn(crypto.subtle, "verify").mockRejectedValue(new DOMException(`boom ${MARK}`, "OperationError"));
    await expectBusy(surface, "OperationError");
  });

  it("a key that cannot be used is 503", async () => {
    const keys = { ...auth, platform: { ...auth.platform, publicKey: undefined as never } };
    await expectBusy("api", "TypeError", { keys });
  });

  it.each(["api", "portal"] as const)("%s: a signature of any length is a bad token, never a fault", async (surface) => {
    const [head, payload] = (await (surface === "api" ? staffToken() : clientToken())).split(".");
    for (const length of [1, 2, 31, 32, 33, 63, 64, 65, 96, 512]) {
      const signature = randomBytes(length).toString("base64url");
      const { res, line } = await send(surface, bearer(`${head}.${payload}.${signature}`));
      expect([length, res.status, line.authRefusal]).toEqual([
        length,
        401,
        "token_invalid:ERR_JWS_SIGNATURE_VERIFICATION_FAILED",
      ]);
    }
  });
});
