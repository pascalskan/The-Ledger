import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Router } from "express";
import { afterAll, describe, expect, it, vi } from "vitest";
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
    workerTasks: () => [{ name: "identity.wired", everyMs: 1000, run: async () => undefined }],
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
    expect(worker!.registries.workerTasks.map((entry) => entry.task.name)).toEqual(["identity.wired"]);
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

describe("startApi and the password threads (G2-224)", { timeout: 60_000 }, () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "ledger-wiring-"));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  function capture() {
    const lines: string[] = [];
    const log = createLogger({ service: "api", level: "debug", destination: { write: (c: string) => void lines.push(c) } });
    return { log, records: () => lines.map((line) => JSON.parse(line) as { level: string; message: string }) };
  }

  it("does not start when no thread can: one FATAL line, exit 1, nothing listens", async () => {
    const { log, records } = capture();
    const exit = vi.fn();
    const api = await startApi({
      modules: probe().modules,
      env: env(),
      loadOptions,
      exit,
      logger: log,
      installRunner: vi.fn(),
      port: 0,
      passwordThreadOptions: { file: path.join(folder, "missing.cjs") },
    });
    expect(api).toBeUndefined();
    expect(exit).toHaveBeenCalledWith(1);
    expect(records().filter((r) => r.level === "FATAL")).toHaveLength(1);
    expect(records().map((r) => r.message)).not.toContain("serving");
  });

  it.each([1, 4])("has started PASSWORD_THREADS=%i threads, each hashed once, before it resolves", async (count) => {
    const started = path.join(folder, `started-${count}`);
    const file = path.join(folder, `records-${count}.cjs`);
    writeFileSync(
      file,
      `const { parentPort } = require("node:worker_threads");
require("node:fs").appendFileSync(${JSON.stringify(started)}, "started\\n");
parentPort.on("message", ({ id }) => {
  require("node:fs").appendFileSync(${JSON.stringify(started)}, "hashed\\n");
  parentPort.postMessage({ id, result: "a hash" });
});
`,
    );
    const api = await startApi({
      modules: probe().modules,
      env: { ...env(), PASSWORD_THREADS: String(count) },
      loadOptions,
      exit: vi.fn(),
      logger: capture().log,
      installRunner: vi.fn(),
      listen: false,
      passwordThreadOptions: { file },
    });
    expect(api).toBeDefined();
    const lines = readFileSync(started, "utf8").trim().split("\n");
    expect(lines.filter((line) => line === "started")).toHaveLength(count);
    expect(lines.filter((line) => line === "hashed")).toHaveLength(count);
    await api!.close();
  });
});
