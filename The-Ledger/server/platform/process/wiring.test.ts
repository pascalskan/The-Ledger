import os from "node:os";
import { randomBytes, randomUUID } from "node:crypto";
import { Router } from "express";
import { describe, expect, it, vi } from "vitest";
import { verifyPlatformToken } from "../auth/jwt";
import { importAuthKeys } from "../auth/keys";
import { createSecretBox } from "../auth/secret-box";
import { loadApiConfig } from "../config";
import { createRuntimePool } from "../db/client";
import type { OutgoingEmail } from "../email/transport";
import { createApiApp } from "../http/app";
import { createLogger } from "../logging/logger";
import type { ModuleDeps, ModuleRegistration } from "../registry/types";
import { stubTenantModule } from "../testing/stub-tenant-module";
import { testKeyEnv } from "../testing/test-env";
import { startApi } from "./start-api";
import { startWorker } from "./start-worker";

// That the entry points hand buildRegistries the keys, the origin and the transport: each process
// is started with a stand-in identity module, and what it was given is used.

const ORIGIN = "https://wired.example.invalid";
const env = () => ({
  NODE_ENV: "development",
  LEDGER_APP_DATABASE_URL: "postgresql://ledger_app:pw-app@127.0.0.1:55432/ledger_test",
  ...testKeyEnv(),
  APP_ORIGIN: ORIGIN,
  TWO_FACTOR_KEYS: `wired:${randomBytes(32).toString("base64")}`,
});
const loadOptions = { appDir: os.tmpdir() };
const logger = createLogger({ service: "api", level: "fatal", destination: { write: () => undefined } });

function probe() {
  let deps: ModuleDeps | undefined;
  const sent: OutgoingEmail[] = [];
  const identity: ModuleRegistration = {
    name: "identity",
    capabilities: ["auth", "email"],
    apiRouters: { "/__identity": (given) => ((deps = given), Router()) },
    subscribers: (given) => ((deps = given), []),
  };
  return {
    modules: [identity, stubTenantModule()],
    emailTransport: { send: async (message: OutgoingEmail) => void sent.push(message) },
    sent,
    deps: () => deps!,
  };
}

async function usesConfiguration(given: ReturnType<typeof probe>, environment: ReturnType<typeof env>) {
  const config = loadApiConfig(environment, loadOptions);
  if (config.mode !== "full") throw new Error("expected full mode");
  const { auth, email } = given.deps();
  await email!.send({ kind: "reset", to: "person@example.invalid", token: "abc" });
  expect(given.sent).toEqual([{ kind: "reset", to: "person@example.invalid", link: `${ORIGIN}/set-password#token=abc` }]);
  const sid = randomUUID();
  const token = await auth!.signAccessToken({ sub: randomUUID(), company_id: randomUUID(), role: "ceo", email: "a@example.invalid", sid });
  await expect(verifyPlatformToken(token, (await importAuthKeys(config)).platform)).resolves.toMatchObject({ sid });
  const aad = Buffer.from("x");
  const sealed = auth!.seal(Buffer.from("secret"), aad);
  expect(createSecretBox(config.twoFactorKeys).open(sealed, aad).toString()).toBe("secret");
}

describe("the entry points wire deps.auth and deps.email", { timeout: 60_000 }, () => {
  it("startApi", async () => {
    const given = probe();
    const environment = env();
    const copy = { ...environment };
    const api = await startApi({ modules: given.modules, emailTransport: given.emailTransport, env: environment, loadOptions, exit: vi.fn(), logger, installRunner: vi.fn(), listen: false });
    expect(api).toBeDefined();
    try {
      await usesConfiguration(given, copy);
    } finally {
      await api!.close();
    }
  });

  it("startWorker", async () => {
    const given = probe();
    const worker = await startWorker({
      modules: given.modules,
      emailTransport: given.emailTransport,
      env: { NODE_ENV: "development", LEDGER_WORKER_DATABASE_URL: "postgresql://ledger_worker:pw@127.0.0.1:55432/ledger_test", APP_ORIGIN: ORIGIN },
      loadOptions,
      exit: vi.fn(),
      logger,
      installRunner: vi.fn(),
      handleSignals: false,
      startLoop: false,
    });
    expect(worker).toBeDefined();
    expect(given.deps().auth).toBeUndefined();
    await given.deps().email!.send({ kind: "reset", to: "person@example.invalid", token: "abc" });
    expect(given.sent).toMatchObject([{ link: `${ORIGIN}/set-password#token=abc` }]);
  });

  it("createApiApp, when it builds the registries itself", async () => {
    const given = probe();
    const environment = env();
    const config = loadApiConfig(environment, loadOptions);
    if (config.mode !== "full") throw new Error("expected full mode");
    const db = createRuntimePool({ settings: config.database, logger, expectedRole: "ledger_app" });
    createApiApp({ config, logger, db, auth: await importAuthKeys(config), modules: given.modules, emailTransport: given.emailTransport });
    await usesConfiguration(given, environment);
    await db.end();
  });
});
