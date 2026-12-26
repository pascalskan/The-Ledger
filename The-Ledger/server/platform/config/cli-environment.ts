import { loadScriptConfig, scrubOwnerVariables, type LoadOptions } from "./env";

// PA-03, Phase 1 spec sections 5.4 and 5.7: the reduced environment of the operator CLI. Only the
// executable wrapper of a script calls this; `run(argv, io)` is given an environment instead.

/** Everything a CLI process keeps: the script's own settings and what Node and the system need. */
export const CLI_ENVIRONMENT_ALLOWLIST = [
  "LEDGER_APP_DATABASE_URL",
  "LEDGER_TEST_SECOND_COMPANY",
  "NODE_ENV",
  "LOG_LEVEL",
  "PATH",
  "HOME",
  "USERPROFILE",
  "TZ",
  "TMPDIR",
  "TEMP",
  "TMP",
  "SystemRoot",
  "LANG",
  "LC_ALL",
  "NODE_EXTRA_CA_CERTS",
] as const;

/**
 * Loads the script configuration (so a bad one throws ConfigError, naming the variable), removes
 * the owner's variables, deletes from `env` every variable not on the allowlist, and returns a copy of
 * what is left. It does not use hardenEnvironment, which would also remove LEDGER_APP_DATABASE_URL.
 * Names compare without regard to case on Windows, where the environment does.
 */
export function loadCliEnvironment(
  env: Record<string, string | undefined> = process.env,
  options: LoadOptions & { readonly platform?: NodeJS.Platform } = {},
): Record<string, string> {
  loadScriptConfig(env, options);
  scrubOwnerVariables(env);
  const windows = (options.platform ?? process.platform) === "win32";
  const fold = (name: string) => (windows ? name.toUpperCase() : name);
  const allowed = new Set(CLI_ENVIRONMENT_ALLOWLIST.map(fold));
  const kept: Record<string, string> = {};
  for (const name of Object.keys(env)) {
    const value = env[name];
    if (value !== undefined && allowed.has(fold(name))) kept[name] = value;
    else delete env[name];
  }
  return kept;
}

/** Removes the script's database URL once its pool is built, as hardenEnvironment does for the services. */
export function forgetScriptDatabaseUrl(env: Record<string, string | undefined> = process.env): void {
  delete env.LEDGER_APP_DATABASE_URL;
}

/**
 * The process's standard input, for the hidden prompt: rule 13 lets no code outside config/ name
 * `process.stdin`. The script wrappers pass it to `run`.
 */
export function processStdin(): NodeJS.ReadableStream {
  return process.stdin;
}
