import express, { type ErrorRequestHandler } from "express";
import supertest from "supertest";
import { describe, expect, it } from "vitest";
import { ServiceBusyError, ValidationError, type ModuleDeps, type UnitOfWork } from "../../platform";
import { portalPublicRoutes } from "./api/public-routes";
import type { AuthDependencies } from "./application/auth-context";
import { createPortalAuthority } from "./application/authority";
import { requestPasswordReset } from "./application/password-links";
import type { AuthorityRecord } from "./domain/repositories";

// The rules of the port's `live`, the process limit of the reset form and what the routes with no token
// do not take, without a database.

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const SESSION = "22222222-2222-4222-8222-222222222222";
const open = { open: true, lifecycleVersion: 3, clientSwitchOffs: 2 };

function authority(record: AuthorityRecord | null, client = { status: "active" as "active" | "inactive", switchOffs: 2 }) {
  const read: string[] = [];
  const port = createPortalAuthority({
    sessions: {
      readAuthority: async () => (read.push("account"), record),
    } as unknown as AuthDependencies["sessions"],
    clients: { read: async () => (read.push("client"), client), ownsSites: async () => false },
  });
  return { check: () => port.check({} as UnitOfWork, ACCOUNT, SESSION), read };
}

const of = (over: Partial<AuthorityRecord>): AuthorityRecord => ({
  clientId: "c",
  status: "active",
  session: open,
  ...over,
});

describe("the portal's authority check", () => {
  it("reads the account and session first and the client second", async () => {
    const { check, read } = authority(of({}));
    expect(await check()).toEqual({ clientId: "c", session: { live: true, tenantLifecycleVersion: 3 } });
    expect(read).toEqual(["account", "client"]);
  });

  it.each([
    ["a revoked or expired session", of({ session: { ...open, open: false } }), undefined],
    ["an invited account", of({ status: "invited" }), undefined],
    ["a deactivated account", of({ status: "deactivated" }), undefined],
    ["an inactive client", of({}), { status: "inactive" as const, switchOffs: 2 }],
    ["a client switched off since the sign-in", of({}), { status: "active" as const, switchOffs: 3 }],
  ])("is not live for %s", async (_, record, client) => {
    expect((await authority(record, client).check())?.session?.live).toBe(false);
  });

  it("answers no session, and no account, as they are", async () => {
    expect(await authority(of({ session: null })).check()).toEqual({ clientId: "c", session: null });
    expect(await authority(null).check()).toBeNull();
  });
});

it("refuses the reset form when the process's bucket is empty, before any database work", async () => {
  const lines: string[] = [];
  const deps = {
    resetBucket: { take: () => false },
    limitedLog: (line: string) => void lines.push(line),
  } as unknown as AuthDependencies;
  await expect(requestPasswordReset(deps, {} as never, { email: "a@example.com" })).rejects.toBeInstanceOf(
    ServiceBusyError,
  );
  expect(lines).toEqual(["portal_reset_rate_exhausted"]);
});

describe("the routes with no token refuse what they do not take, before any work", () => {
  /** Every dependency a handler reaches for is noted: a refused request reaches for none. */
  function app() {
    const touched: string[] = [];
    const deps = new Proxy({} as AuthDependencies, { get: (_, name) => void touched.push(String(name)) });
    const server = express().use(express.json());
    for (const route of portalPublicRoutes(() => deps)) server.post(route.path, route.handler({} as ModuleDeps));
    const refused: ErrorRequestHandler = (error, _req, res, _next) =>
      void res.status(error instanceof ValidationError ? 400 : 500).end();
    return { server: server.use(refused), touched };
  }
  const send = async (path: string, body?: object | string) => {
    const { server, touched } = app();
    const request = supertest(server).post(path).set("Cookie", "ledger_portal_refresh=x");
    const res = await (body === undefined ? request : request.send(body));
    return [res.status, res.headers["set-cookie"], touched];
  };

  // A body each would go on with, so that a 400 here is the query's alone.
  it.each([
    ["/auth/login", { email: "a@example.com", password: "a long enough passphrase" }],
    ["/auth/refresh", undefined],
    ["/auth/refresh/logout", undefined],
    ["/auth/password-reset", { email: "a@example.com" }],
    ["/auth/password", { token: `${ACCOUNT}.${"A".repeat(43)}`, password: "a long enough passphrase" }],
  ])("%s takes no query", async (path, body) => {
    expect(await send(`${path}?companyId=x`, body)).toEqual([400, undefined, []]);
  });

  it.each(["/auth/refresh", "/auth/refresh/logout"])("%s takes no body", async (path) => {
    expect(await send(path, { companyId: "x" })).toEqual([400, undefined, []]);
    expect(await send(path, "companyId=x")).toEqual([400, undefined, []]);
  });
});
