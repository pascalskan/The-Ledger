import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  checkFirstCeoInput,
  createIdentityAdmin,
  InvalidValueError as InvalidCeoValueError,
  RefusedError,
} from "../modules/identity/admin";
import { createIdentityModule } from "../modules/identity/index";
import {
  checkProvisionInput,
  CompanyAlreadyExistsError,
  ConfirmationMismatchError,
  createTenantAdmin,
  InvalidTenantTransitionError,
  InvalidValueError,
  NotAuthorisedError,
  PlanNotAssignableError,
  PlanNotFoundError,
  SamePlanError,
  SecondCompanyNotAllowedError,
  TenantNotActiveError,
  TenantNotFoundError,
} from "../modules/tenant/admin";
import { tenantModule } from "../modules/tenant/index";
import { ValidationError, type Logger, type UnitOfWork } from "../platform";
import {
  createScriptLogger,
  forgetScriptDatabaseUrl,
  installCrashHandlers,
  loadCliEnvironment,
  loadScriptConfig,
  openScriptRuntime,
  processStdin,
  readHidden,
  toCompanyId,
  type ScriptRuntime,
} from "../platform/system/index";

// The platform administrator's commands (Phase 1 spec §5.4). This file reads the command line,
// calls a use case and prints what happened. It holds no business rule and no SQL.
//
// stdout carries the one result line; everything else goes to stderr. No value from the command
// line is printed, apart from the company ID and a currency already found to be a real code.

interface ScriptIo {
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Where `provision` reads the first CEO from: never from options, which the shell keeps. */
  readonly stdin?: NodeJS.ReadableStream;
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
}

/** Each command's options, all required, in the order a missing one is reported. */
const COMMANDS = {
  provision: ["operator", "name", "plan", "currency"],
  suspend: ["operator", "company", "reason"],
  reactivate: ["operator", "company", "reason"],
  terminate: ["operator", "company", "reason", "confirm"],
  "change-plan": ["operator", "company", "plan", "reason"],
  show: ["company"],
} as const;

type Command = keyof typeof COMMANDS;

const FIRST_CEO_QUESTIONS = ["First CEO's name:", "First CEO's e-mail address:", "Type the e-mail address again:"];

interface FirstCeo {
  readonly name: string;
  readonly email: string;
}

interface CommandLine {
  readonly command: Command;
  readonly values: Readonly<Record<string, string>>;
  readonly demo: boolean;
}

class UsageError extends Error {
  constructor(readonly option?: string) {
    super("The command or its options are not valid.");
  }
}

const OPTION_OF_FIELD: Readonly<Record<string, string>> = {
  name: "--name",
  planCode: "--plan",
  defaultCurrency: "--currency",
  reason: "--reason",
  operator: "--operator",
};

const REFUSALS = [
  [TenantNotFoundError, "NOT_FOUND"],
  [InvalidTenantTransitionError, "INVALID_TENANT_TRANSITION"],
  [TenantNotActiveError, "TENANT_TERMINATED"],
  [PlanNotFoundError, "PLAN_NOT_FOUND"],
  [PlanNotAssignableError, "PLAN_NOT_ASSIGNABLE"],
  [SamePlanError, "SAME_PLAN"],
  [ConfirmationMismatchError, "CONFIRMATION_MISMATCH"],
  [CompanyAlreadyExistsError, "COMPANY_EXISTS"],
  [SecondCompanyNotAllowedError, "SECOND_COMPANY_NOT_ALLOWED"],
  [NotAuthorisedError, "FORBIDDEN"],
] as const;

/** Identity's refusals that `provision` can meet; its error carries the code only. */
const CEO_REFUSALS: Readonly<Record<string, string>> = {
  ADDRESS_IN_USE: "That e-mail address cannot be used. Nothing was changed.",
};

/**
 * Only `--name value` pairs and, for `provision`, `--demo`: an unknown or repeated option,
 * `--name=value`, `--` and any other word are refused. parseArgs' own messages quote the
 * arguments, so none is passed on.
 */
function readCommandLine(argv: readonly string[]): CommandLine {
  const [command, ...rest] = argv;
  if (command === undefined || !Object.hasOwn(COMMANDS, command)) throw new UsageError();
  const names: readonly string[] = COMMANDS[command as Command];

  const options: Record<string, { type: "string" | "boolean" }> = {};
  for (const name of names) options[name] = { type: "string" };
  if (command === "provision") options.demo = { type: "boolean" };

  let parsed;
  try {
    parsed = parseArgs({ args: rest, options, strict: true, allowPositionals: false, tokens: true });
  } catch {
    throw new UsageError();
  }
  const seen = new Set<string>();
  for (const token of parsed.tokens) {
    if (token.kind !== "option" || token.inlineValue === true || seen.has(token.name)) throw new UsageError();
    seen.add(token.name);
  }

  const values: Record<string, string> = {};
  for (const name of names) {
    const value = parsed.values[name];
    if (typeof value !== "string") throw new UsageError(`--${name}`);
    values[name] = value;
  }
  // parseArgs takes a lone "-" as a value; no value may start with one. A company is left to the
  // check of its form, which names the option.
  if (names.some((name) => name !== "company" && values[name].startsWith("-"))) throw new UsageError();
  return { command: command as Command, values, demo: parsed.values.demo === true };
}

/** The company a command is about, in the platform's own form. */
function companyOf(line: CommandLine): string {
  if (line.command === "provision") return randomUUID();
  try {
    return toCompanyId(line.values.company);
  } catch {
    throw new UsageError("--company");
  }
}

const writeLine = (stream: ScriptIo["stdout"], value: object): void => void stream.write(`${JSON.stringify(value)}\n`);

/** The first CEO from standard input, checked before anything is opened. No value is printed. */
async function readFirstCeo(io: ScriptIo): Promise<FirstCeo> {
  const input = io.stdin ?? Readable.from([]);
  const [name, email, again] = await readHidden(FIRST_CEO_QUESTIONS, { input, output: io.stderr });
  // Addresses are stored trimmed and in lower case, so those differences are no mistype.
  if (again.trim().toLowerCase() !== email.trim().toLowerCase()) {
    throw new ValidationError("The two e-mail addresses do not match.");
  }
  checkFirstCeoInput({ name, email });
  return { name, email };
}

/** PostgreSQL's lock_not_available, on the error or up to three levels of its cause chain. */
function isBusy(error: unknown, depth = 0): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, cause } = error as { code?: unknown; cause?: unknown };
  return code === "55P03" || (depth < 3 && isBusy(cause, depth + 1));
}

function startupFailed(stderr: ScriptIo["stderr"], logger: Logger, error: unknown): number {
  // A ConfigError names the variables at fault, never their values.
  logger.error({ err: error }, "The script could not start");
  writeLine(stderr, {
    outcome: "failed",
    code: "STARTUP_FAILED",
    message: "The script could not start. Check its configuration and database connection.",
  });
  return 2;
}

/** The refusal or failure line of an error and the exit code that goes with it. */
function report(error: unknown, stderr: ScriptIo["stderr"], logger: Logger): number {
  const refused = (code: string, message: string, option?: string) =>
    writeLine(stderr, { outcome: "refused", code, message, ...(option === undefined ? {} : { option }) });

  if (error instanceof UsageError) {
    refused("USAGE_ERROR", error.message, error.option);
    return 1;
  }
  // A prompt that got no usable value, and a name or address the rules refuse: no option to name.
  if (error instanceof ValidationError || error instanceof InvalidCeoValueError) {
    refused("VALIDATION_ERROR", error.message);
    return 1;
  }
  if (error instanceof RefusedError && Object.hasOwn(CEO_REFUSALS, error.code)) {
    refused(error.code, CEO_REFUSALS[error.code]);
    return 3;
  }
  if (error instanceof InvalidValueError) {
    refused("VALIDATION_ERROR", error.message, OPTION_OF_FIELD[error.field]);
    return 1;
  }
  for (const [type, code] of REFUSALS) {
    if (error instanceof type) {
      refused(code, error.message);
      return 3;
    }
  }
  if (isBusy(error)) {
    writeLine(stderr, { outcome: "failed", code: "SERVICE_BUSY", message: "The service is busy. Please try again." });
    return 5;
  }
  // Which includes a connection lost at COMMIT: `show` says what was stored.
  logger.error({ err: error }, "The command failed");
  writeLine(stderr, { outcome: "failed", code: "INTERNAL_ERROR", message: "An unexpected error occurred." });
  return 4;
}

/** Runs one command in an open runtime and returns the result line. */
async function execute(
  runtime: ScriptRuntime,
  line: CommandLine,
  companyId: string,
  scriptRunId: string,
  { ceo, allowSecondCompany }: { readonly ceo: FirstCeo | undefined; readonly allowSecondCompany: boolean },
): Promise<object> {
  const admin = createTenantAdmin({ logger: runtime.logger, allowSecondCompany });
  const { values } = line;
  const context = runtime.createContext(companyId, "tenant-cli");
  const inUnit = <T>(work: (uow: UnitOfWork) => Promise<T>) => runtime.runInTransactionAs("tenant", context, work);
  const operator = <C extends Command>(command: C) => ({
    name: values.operator,
    hostAccount: os.userInfo().username,
    scriptRunId,
    command,
  });
  const done = (result: { status: string }) => ({ outcome: "ok", companyId, status: result.status, scriptRunId });
  const { reason } = values;

  switch (line.command) {
    case "provision": {
      const identity = createIdentityAdmin({ logger: runtime.logger });
      const platform = operator("provision");
      // One unit: an address already in use leaves no company behind.
      return inUnit(async (uow) => {
        const result = await admin.provisionTenant(uow, {
          name: values.name,
          planCode: values.plan,
          defaultCurrency: values.currency,
          isDemo: line.demo,
          operator: platform,
        });
        const { name, hostAccount, command } = platform;
        const { userId } = await identity.createInitialCeo(runtime.adopt(uow, "identity"), {
          ...ceo!,
          // Trimmed, so both audit entries name the operator alike.
          platformAdmin: { operator: name.trim(), hostAccount, scriptRunId, command },
        });
        return { ...done(result), ceoUserId: userId };
      });
    }
    case "suspend":
      return done(await inUnit((uow) => admin.suspendTenant(uow, { reason, operator: operator("suspend") })));
    case "reactivate":
      return done(await inUnit((uow) => admin.reactivateTenant(uow, { reason, operator: operator("reactivate") })));
    case "terminate":
      return done(
        await inUnit((uow) =>
          admin.terminateTenant(uow, { reason, operator: operator("terminate"), confirmCompanyId: values.confirm }),
        ),
      );
    case "change-plan":
      return done(
        await inUnit((uow) =>
          admin.changeTenantPlan(uow, { planCode: values.plan, reason, operator: operator("change-plan") }),
        ),
      );
    case "show":
      return inUnit((uow) => admin.showTenant(uow));
  }
}

/**
 * Runs one command line and returns the exit code (§5.4 item 7). It reads nothing but `io.env`
 * and never touches the process environment.
 */
export async function run(argv: readonly string[], io: ScriptIo): Promise<number> {
  let logger = createScriptLogger("info", io.stderr);
  let line: CommandLine;
  let companyId: string;
  let ceo: FirstCeo | undefined;
  try {
    line = readCommandLine(argv);
    companyId = companyOf(line);
    // Before anything is opened, so a mistyped value stops here.
    if (line.command === "provision") {
      const { operator, name, plan, currency } = line.values;
      checkProvisionInput({
        operator: { name: operator, hostAccount: os.userInfo().username, scriptRunId: randomUUID(), command: "provision" },
        name,
        planCode: plan,
        defaultCurrency: currency,
      });
      ceo = await readFirstCeo(io);
    }
  } catch (error) {
    return report(error, io.stderr, logger);
  }

  let runtime: ScriptRuntime;
  try {
    logger = createScriptLogger(loadScriptConfig(io.env).logLevel, io.stderr);
    runtime = await openScriptRuntime([tenantModule, createIdentityModule()], io.env, { logger });
  } catch (error) {
    return startupFailed(io.stderr, logger, error);
  }

  try {
    const scriptRunId = randomUUID();
    logger.info({ scriptRunId, dbRole: runtime.dbRole }, "Script started");
    // Printed before the transaction, so the ID is known even if the process dies after the commit.
    if (line.command === "provision") {
      const { currency } = line.values;
      writeLine(io.stderr, { outcome: "started", command: "provision", companyId, currency, scriptRunId });
    }
    writeLine(io.stdout, await execute(runtime, line, companyId, scriptRunId, {
      ceo,
      allowSecondCompany: Boolean(io.env.LEDGER_TEST_SECOND_COMPANY),
    }));
    return 0;
  } catch (error) {
    return report(error, io.stderr, logger);
  } finally {
    // The outcome is already decided: a pool that will not close must not change it.
    await runtime.close().catch((error: unknown) => logger.warn({ err: error }, "The database pool did not close"));
  }
}

/** The process around `run`: only this reads the process's arguments, streams and environment. */
async function main(): Promise<void> {
  const logger = createScriptLogger();
  installCrashHandlers(logger, () => process.exit(4));
  let env: Record<string, string>;
  try {
    env = loadCliEnvironment();
  } catch (error) {
    process.exitCode = startupFailed(process.stderr, logger, error);
    return;
  }
  forgetScriptDatabaseUrl();
  // The exit code is left for the process to end with, so that no output is cut off.
  process.exitCode = await run(process.argv.slice(2), {
    env,
    stdin: processStdin(),
    stdout: process.stdout,
    stderr: process.stderr,
  });
}

/** Whether node was started on this file. A test that imports it runs nothing. */
function isEntryPoint(entry: string | undefined): boolean {
  if (entry === undefined) return false;
  // By the file each path really names: through a junction or a link the two differ as text, and
  // a miss here would end with exit 0 and nothing done.
  const real = (file: string) => realpathSync.native(path.resolve(file));
  const self = real(fileURLToPath(import.meta.url));
  try {
    return real(entry) === self;
  } catch {
    return real(`${entry}.ts`) === self;
  }
}

if (isEntryPoint(process.argv[1])) void main();
