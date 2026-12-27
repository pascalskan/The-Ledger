import os from "node:os";
import { describe, expect, it } from "vitest";
import { ConfigError } from "../errors/config-error";
import { CLI_ENVIRONMENT_ALLOWLIST, forgetScriptDatabaseUrl, loadCliEnvironment } from "./cli-environment";

// PA-03, Phase 1 sections 5.4 and 5.7; G1-75 at unit level (the real child process is D2).

const appUrl = "postgresql://ledger_app:pw-app@127.0.0.1:55432/ledger_test";
const options = { appDir: os.tmpdir() };

const secrets = {
  DATABASE_URL: "postgresql://postgres:x@helium/heliumdb",
  PGPASSWORD: "x",
  PGHOST: "helium",
  PGUSER: "postgres",
  LEDGER_MIGRATION_DATABASE_URL: "postgresql://postgres:x@h/d",
  LEDGER_MIGRATION_DATABASE_URL_TEST: "x",
  LEDGER_WORKER_DATABASE_URL: "x",
  LEDGER_APP_DATABASE_URL_TEST: "x",
  JWT_PRIVATE_KEY: "x",
  JWT_PUBLIC_KEY: "x",
  PORTAL_JWT_SECRET: "x",
  SOME_OTHER_SECRET: "x",
  VITEST: "1",
  REPL_ID: "x",
};
const kept = {
  LEDGER_APP_DATABASE_URL: appUrl,
  NODE_ENV: "development",
  LOG_LEVEL: "info",
  PATH: "/bin",
  NODE_EXTRA_CA_CERTS: "/certs/ca.pem",
  HOME: "/home/o",
  TZ: "UTC",
};

describe("loadCliEnvironment (G1-75)", () => {
  it("keeps exactly the allowlisted variables, deletes every other from the environment, and returns a copy", () => {
    const env: Record<string, string | undefined> = { ...secrets, ...kept };
    const result = loadCliEnvironment(env, options);
    expect(result).toEqual(kept);
    expect(env).toEqual(kept);
    expect(result).not.toBe(env);
    for (const name of Object.keys(secrets)) expect(name in env, name).toBe(false);
  });

  it("the allowlist is the one the spec names", () => {
    expect([...CLI_ENVIRONMENT_ALLOWLIST]).toEqual([
      "LEDGER_APP_DATABASE_URL", "LEDGER_TEST_SECOND_COMPANY", "NODE_ENV", "LOG_LEVEL", "PATH", "HOME", "USERPROFILE", "TZ", "TMPDIR", "TEMP", "TMP",
      "SystemRoot", "LANG", "LC_ALL", "NODE_EXTRA_CA_CERTS",
    ]);
  });

  it("compares names without case on Windows, exactly elsewhere", () => {
    const env = () => ({ LEDGER_APP_DATABASE_URL: appUrl, Path: "a", SYSTEMROOT: "c" });
    expect(Object.keys(loadCliEnvironment(env(), { ...options, platform: "win32" })).sort()).toEqual(["LEDGER_APP_DATABASE_URL", "Path", "SYSTEMROOT"]);
    expect(Object.keys(loadCliEnvironment(env(), { ...options, platform: "linux" }))).toEqual(["LEDGER_APP_DATABASE_URL"]);
  });

  it("does not rely on hardenEnvironment: the script's own URL survives", () => {
    expect(loadCliEnvironment({ LEDGER_APP_DATABASE_URL: appUrl }, options)).toEqual({ LEDGER_APP_DATABASE_URL: appUrl });
  });

  it("a bad configuration throws a ConfigError naming the variable, before anything is deleted", () => {
    const env: Record<string, string | undefined> = { ...secrets, NODE_ENV: "development" };
    expect(() => loadCliEnvironment(env, options)).toThrow(ConfigError);
    expect(env.SOME_OTHER_SECRET).toBe("x");
    expect(() => loadCliEnvironment({ LEDGER_APP_DATABASE_URL: "postgresql://u:p@db.example.com/d", NODE_ENV: "development" }, options)).toThrow(ConfigError);
  });

  it("forgetScriptDatabaseUrl removes only the database URL", () => {
    const env: Record<string, string | undefined> = { LEDGER_APP_DATABASE_URL: appUrl, PATH: "/bin" };
    forgetScriptDatabaseUrl(env);
    expect(env).toEqual({ PATH: "/bin" });
  });
});
