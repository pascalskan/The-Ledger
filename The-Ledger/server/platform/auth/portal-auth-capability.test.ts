import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import os from "node:os";
import type { Request } from "express";
import { beforeAll, describe, expect, it } from "vitest";
import { loadApiConfig } from "../config";
import { assertLiveContext } from "../context/execution-context";
import type { DbPool } from "../db/client";
import { createLogger } from "../logging/logger";
import type { AuthCapability, PortalAuthCapability } from "../registry/capabilities";
import { buildRegistries } from "../registry/build-registries";
import type { ModuleDeps } from "../registry/types";
import { stubTenantModule } from "../testing/stub-tenant-module";
import { ServiceBusyError } from "../errors/platform-errors";
import { verifyPlatformToken, verifyPortalToken } from "./jwt";
import { importAuthKeys, type AuthKeys } from "./keys";
import { PORTAL_PASSWORD_PLACES } from "./portal-auth-capability";

// PA6a-01: `portal` cannot sign a staff token or make a staff context, and `identity` cannot do the
// portal's. The `@ts-expect-error` lines are the type half: `npm run check` fails if one stops failing.

let auth: AuthKeys;
let identity: AuthCapability;
let portal: PortalAuthCapability;
const seen = new Map<string, ModuleDeps>();

const companyId = randomUUID();
const account = { companyId, accountId: randomUUID(), clientId: randomUUID() };
const staffClaims = { sub: randomUUID(), company_id: companyId, role: "ceo" as const, email: "a@b.invalid", sid: randomUUID() };
const portalClaims = { sub: account.accountId, company_id: companyId, client_id: account.clientId, role: "client" as const, sid: randomUUID() };

const fakeRequest = () => {
  const res = Object.assign(new EventEmitter(), { writableFinished: false, destroyed: false });
  return { req: { res } as unknown as Request, res };
};

beforeAll(async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const config = loadApiConfig(
    {
      NODE_ENV: "development",
      LEDGER_APP_DATABASE_URL: "postgresql://ledger_app:pw@127.0.0.1:55432/ledger_test",
      JWT_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      JWT_PUBLIC_KEY: publicKey.export({ type: "spki", format: "pem" }).toString(),
      PORTAL_JWT_SECRET: randomBytes(48).toString("base64"),
      APP_ORIGIN: "http://localhost:5000",
      TWO_FACTOR_KEYS: `test:${randomBytes(32).toString("base64")}`,
    },
    { appDir: os.tmpdir() },
  );
  if (config.mode !== "full") throw new Error("expected full mode");
  auth = await importAuthKeys(config);
  const observed = (name: string, capability: "auth" | "portal_auth") => ({
    name,
    capabilities: [capability],
    apiRouters: {
      [`/${name}`]: (deps: ModuleDeps) => {
        seen.set(name, deps);
        return ((_req: unknown, _res: unknown, next: () => void) => next()) as never;
      },
    },
  });
  buildRegistries({
    modules: [observed("identity", "auth"), observed("portal", "portal_auth"), stubTenantModule()],
    process: "api",
    pool: { role: "ledger_app" } as DbPool,
    logger: createLogger({ service: "api", level: "fatal" }),
    nodeEnv: "test",
    tokenKeys: auth.platform,
    twoFactorKeys: config.twoFactorKeys,
    portalTokenKey: auth.portal,
  });
  identity = seen.get("identity")!.auth!;
  portal = seen.get("portal")!.portalAuth!;
});

describe("each module gets its own member and no other (PA6a-01)", () => {
  it("has exactly these members", () => {
    expect(seen.get("portal")!.auth).toBeUndefined();
    expect(seen.get("identity")!.portalAuth).toBeUndefined();
    expect(Object.keys(portal).sort()).toEqual(["accountContext", "passwords", "runWithoutCompany", "signPortalToken", "systemContext"]);
    expect(Object.keys(identity).sort()).toEqual(
      ["open", "passwords", "runForSend", "runWithoutCompany", "seal", "signAccessToken", "systemContext", "userContext"],
    );
  });

  it("(PA6a-08) gives the portal its share of the one queue, and Identity the whole of it", async () => {
    const held: ((match: boolean) => void)[] = [];
    const deps = new Map<string, ModuleDeps>();
    const observed = (name: string, capability: "auth" | "portal_auth") => ({
      name,
      capabilities: [capability],
      apiRouters: {
        [`/${name}`]: (given: ModuleDeps) => (deps.set(name, given), ((_q: unknown, _s: unknown, next: () => void) => next()) as never),
      },
    });
    buildRegistries({
      modules: [observed("identity", "auth"), observed("portal", "portal_auth"), stubTenantModule()],
      process: "api",
      pool: { role: "ledger_app" } as DbPool,
      logger: createLogger({ service: "api", level: "fatal" }),
      nodeEnv: "test",
      tokenKeys: auth.platform,
      twoFactorKeys: [{ id: "k1", key: randomBytes(32) }],
      portalTokenKey: auth.portal,
      passwordEngine: {
        threads: 1,
        hashMs: 200,
        hash: async () => "hashed",
        compare: () => new Promise<boolean>((resolve) => held.push(resolve)),
      },
    });
    const compare = (passwords: AuthCapability["passwords"]) => passwords.withTurn(undefined, (turn) => turn.compare("p", "h"));
    const portalCalls = Array.from({ length: PORTAL_PASSWORD_PLACES }, () => compare(deps.get("portal")!.portalAuth!.passwords));
    expect(PORTAL_PASSWORD_PLACES).toBe(5);
    await expect(compare(deps.get("portal")!.portalAuth!.passwords)).rejects.toBeInstanceOf(ServiceBusyError);
    const staff = compare(deps.get("identity")!.auth!.passwords);
    for (let done = 0; done < 6; done += 1) {
      await new Promise((resolve) => setImmediate(resolve));
      held.shift()!(true);
    }
    await expect(Promise.all([...portalCalls, staff])).resolves.toEqual(Array(6).fill(true));
  });

  it("(PA6a-06) the wired portal sends exactly its own e-mail kinds, and Identity exactly its own", async () => {
    const sent: string[] = [];
    const deps = new Map<string, ModuleDeps>();
    const observed = (name: string) => ({
      name,
      capabilities: ["email" as const],
      apiRouters: {
        [`/${name}`]: (given: ModuleDeps) => (deps.set(name, given), ((_q: unknown, _s: unknown, next: () => void) => next()) as never),
      },
    });
    buildRegistries({
      modules: [observed("identity"), observed("portal"), stubTenantModule()],
      process: "api",
      pool: { role: "ledger_app" } as DbPool,
      logger: createLogger({ service: "api", level: "fatal" }),
      nodeEnv: "test",
      appOrigin: "https://x.invalid",
      emailTransport: { send: async (message) => void sent.push(message.kind) },
    });
    const all = ["invitation", "reset", "two_factor", "sign_in_code", "portal_invitation", "portal_reset"] as const;
    for (const [name, own] of [
      ["portal", ["portal_invitation", "portal_reset"]],
      ["identity", ["invitation", "reset", "two_factor", "sign_in_code"]],
    ] as const) {
      sent.length = 0;
      for (const kind of all) {
        const message = kind === "sign_in_code" ? { kind, to: "a@x.invalid", code: "123456" } : { kind, to: "a@x.invalid", token: "t" };
        await deps.get(name)!.email!.send(message).catch(() => undefined);
      }
      expect(sent).toEqual(own);
    }
  });

  it("has no type for the other's doings", () => {
    const never = () => {
      // @ts-expect-error the portal signs no staff token
      void portal.signAccessToken;
      // @ts-expect-error the portal makes no staff user's context
      void portal.userContext;
      // @ts-expect-error nor one that outlives the response
      void portal.runForSend;
      // @ts-expect-error nor opens a two-factor secret
      void portal.open;
      // @ts-expect-error Identity signs no portal token
      void identity.signPortalToken;
      // @ts-expect-error nor makes a portal account's context
      void identity.accountContext;
      // @ts-expect-error a staff role is not a portal claim
      void portal.signPortalToken({ ...portalClaims, role: "ceo" });
      // @ts-expect-error a client is not a staff role
      void identity.signAccessToken({ ...staffClaims, role: "client" });
      // @ts-expect-error nor a staff user's
      void identity.userContext({} as Request, { companyId, userId: staffClaims.sub, role: "client" });
    };
    expect(never).toBeTypeOf("function");
  });

  it("refuses at run time what the types refuse", async () => {
    await expect(portal.signPortalToken(staffClaims as never)).rejects.toThrow();
    await expect(portal.signPortalToken({ ...portalClaims, role: "ceo" } as never)).rejects.toThrow();
    await expect(identity.signAccessToken({ ...portalClaims } as never)).rejects.toThrow();
    await expect(identity.signAccessToken({ ...staffClaims, role: "client" } as never)).rejects.toThrow();
    expect(() => identity.userContext(fakeRequest().req, { companyId, userId: staffClaims.sub, role: "client" as never })).toThrow();
  });

  it("makes a portal account's context whatever else the object holds, and it ends with the response", () => {
    const { req, res } = fakeRequest();
    const context = portal.accountContext(req, { ...account, role: "ceo", kind: "user", userId: staffClaims.sub } as never);
    expect(context.actor).toEqual({ kind: "portal_user", portalAccountId: account.accountId, clientId: account.clientId, role: "client" });
    const system = portal.systemContext(req, companyId);
    expect(system.actor).toEqual({ kind: "system", component: "platform.portalAuth" });
    res.emit("close");
    for (const dead of [context, system]) expect(() => assertLiveContext(dead)).toThrow();
  });

  it("signs a portal token that only the portal's verifier takes, and Identity's only the staff one", async () => {
    const token = await portal.signPortalToken(portalClaims);
    await expect(verifyPortalToken(token, auth.portal)).resolves.toEqual(portalClaims);
    await expect(verifyPlatformToken(token, auth.platform)).rejects.toThrow();
    const staff = await identity.signAccessToken(staffClaims);
    await expect(verifyPortalToken(staff, auth.portal)).rejects.toThrow();
  });
});
