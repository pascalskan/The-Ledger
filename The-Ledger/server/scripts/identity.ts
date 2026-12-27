import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  checkAddress,
  checkFirstCeoInput,
  checkOperatorInput,
  CompanyNotFoundError,
  createIdentityAdmin,
  InvalidValueError,
  LastActiveCeoError,
  NotACeoError,
  NotInvitedError,
  RefusedError,
  UserDeactivatedError,
  type PlatformAdminRecord,
} from "../modules/identity/admin";
import { createIdentityModule } from "../modules/identity/index";
import { tenantModule } from "../modules/tenant/index";
import { NotFoundError, ValidationError, type Logger, type UnitOfWork } from "../platform";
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

// The system operator's commands for a company's accounts (Phase 2 spec §5.8, Phase 1 §5.4).
// This file reads the command line and standard input, calls a use case and prints what happened.
// It holds no business rule and no SQL.
//
// stdout carries the one result line; everything else goes to stderr. A name or an address is read
// from standard input only and is never printed. A script may import no other script, so what this
// one has in common with tenant.ts is written here again.

interface ScriptIo {
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Where names and addresses are read from. */
  readonly stdin?: NodeJS.ReadableStream;
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
}

interface Question {
  readonly asks: "none" | "address" | "ceo";
  readonly prompts: readonly string[];
}

const NOTHING: Question = { asks: "none", prompts: [] };
const ceo = (who: string): Question => ({
  asks: "ceo",
  prompts: [`${who} CEO's name:`, `${who} CEO's e-mail address:`, "Type the e-mail address again:"],
});

/** Each command's required options, in the order a missing one is reported, and what it asks for. */
const COMMANDS = {
  "create-first-ceo": { options: ["operator", "company"], question: ceo("First") },
  "correct-address": {
    options: ["operator", "company", "user", "reason"],
    question: { asks: "address", prompts: ["New e-mail address:", "Type the e-mail address again:"] },
  },
  "resend-invitation": { options: ["operator", "company", "user"], question: NOTHING },
  "list-ceos": { options: ["operator", "company"], question: NOTHING },
  "clear-block": { options: ["operator", "company", "user"], question: NOTHING },
  "create-recovery-ceo": { options: ["operator", "company", "reason"], question: ceo("New") },
  "deactivate-user": { options: ["operator", "company", "user", "reason"], question: NOTHING },
  "reset-two-factor": { options: ["operator", "company", "user", "reason"], question: NOTHING },
  "two-factor-keys": { options: ["operator", "company"], question: NOTHING },
} as const satisfies Record<string, { options: readonly string[]; question: Question }>;

type Command = keyof typeof COMMANDS;

interface CommandLine {
  readonly command: Command;
  readonly values: Readonly<Record<string, string>>;
}

class UsageError extends Error {
  constructor(readonly option?: string) {
    super("The command or its options are not valid.");
  }
}

class AddressMismatchError extends Error {
  constructor() {
    super("The two e-mail addresses do not match.");
  }
}

const OPTION_OF_FIELD: Readonly<Record<string, string>> = { operator: "--operator", reason: "--reason" };

/** The sentences of §5.8. The ones for NOT_A_CEO depend on the command. */
const REFUSED: Readonly<Record<string, string>> = {
  ADDRESS_IN_USE: "That e-mail address cannot be used. Nothing was changed.",
  CEO_EXISTS: "This company already has a CEO. Nothing was changed.",
  ADDRESS_ARCHIVED:
    "That address belongs to an archived account. Reactivate that account, or use another address. Nothing was changed.",
  INVITATION_LIMIT: "Too many links have been requested for this address. Nothing was sent. Try again later.",
  TENANT_SUSPENDED: "This account is suspended.",
  TENANT_TERMINATED: "This account has been closed.",
};

/**
 * Only `--name value` pairs: an unknown or repeated option, `--name=value`, `--` and any other
 * word are refused. parseArgs' own messages quote the arguments, so none is passed on.
 */
function readCommandLine(argv: readonly string[]): CommandLine {
  const [command, ...rest] = argv;
  if (command === undefined || !Object.hasOwn(COMMANDS, command)) throw new UsageError();
  const required: readonly string[] = COMMANDS[command as Command].options;
  const names = command === "create-recovery-ceo" ? [...required, "replace"] : required;

  const options = Object.fromEntries(names.map((name) => [name, { type: "string" as const }]));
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
    if (typeof value === "string") values[name] = value;
    else if (required.includes(name)) throw new UsageError(`--${name}`);
  }
  // parseArgs takes a lone "-" as a value; no value may start with one.
  if (Object.entries(values).some(([name, value]) => name !== "company" && value.startsWith("-"))) {
    throw new UsageError();
  }
  return { command: command as Command, values };
}

function companyOf(line: CommandLine): string {
  try {
    return toCompanyId(line.values.company);
  } catch {
    throw new UsageError("--company");
  }
}

interface Answers {
  readonly name: string;
  readonly email: string;
}

/** Asked before anything is opened or looked up; what can be refused here, is. */
async function ask(question: Question, io: ScriptIo): Promise<Answers> {
  if (question.asks === "none") return { name: "", email: "" };
  const answers = await readHidden(question.prompts, { input: io.stdin ?? Readable.from([]), output: io.stderr });
  const [email, again] = answers.slice(-2);
  if (email.trim().toLowerCase() !== again.trim().toLowerCase()) throw new AddressMismatchError();
  const name = question.asks === "ceo" ? answers[0] : "";
  if (question.asks === "ceo") checkFirstCeoInput({ name, email });
  else checkAddress(email);
  return { name, email };
}

const writeLine = (stream: ScriptIo["stdout"], value: object): void => void stream.write(`${JSON.stringify(value)}\n`);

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

/** The code and sentence of a refusal by a use case, or undefined for anything else. */
function refusalOf(error: unknown, command: Command | undefined): [string, string] | undefined {
  if (error instanceof CompanyNotFoundError) return ["NOT_FOUND", "The company was not found."];
  if (error instanceof NotFoundError) return ["NOT_FOUND", "The user was not found."];
  if (error instanceof NotACeoError) {
    return command === "reset-two-factor"
      ? ["NOT_A_CEO", "The company's CEO resets this user. Nothing was changed."]
      : ["NOT_A_CEO", "That user is not a CEO. Nothing was changed."];
  }
  if (error instanceof NotInvitedError) return ["NOT_INVITED", "This user is not waiting for an invitation."];
  if (error instanceof LastActiveCeoError) {
    return ["LAST_ACTIVE_CEO", "A company must keep at least one active CEO. Nothing was changed."];
  }
  if (error instanceof UserDeactivatedError) {
    return ["USER_DEACTIVATED", "This account is archived. Nothing was changed."];
  }
  if (error instanceof RefusedError && Object.hasOwn(REFUSED, error.code)) return [error.code, REFUSED[error.code]];
  return undefined;
}

/** The refusal or failure line of an error and the exit code that goes with it. */
function report(error: unknown, command: Command | undefined, stderr: ScriptIo["stderr"], logger: Logger): number {
  const refused = (code: string, message: string, option?: string) => {
    writeLine(stderr, { outcome: "refused", code, message, ...(option === undefined ? {} : { option }) });
    if (code === "USAGE_ERROR" || option === "--reason") {
      logger.info("For --reason give a ticket reference, never a name or an address: it is kept for good");
    }
  };

  if (error instanceof UsageError) {
    refused("USAGE_ERROR", error.message, error.option);
    return 1;
  }
  if (error instanceof InvalidValueError) {
    refused("VALIDATION_ERROR", error.message, OPTION_OF_FIELD[error.field]);
    return 1;
  }
  // A line that is missing, empty or too long.
  if (error instanceof ValidationError || error instanceof AddressMismatchError) {
    refused("VALIDATION_ERROR", error.message);
    return 1;
  }
  const refusal = refusalOf(error, command);
  if (refusal !== undefined) {
    refused(...refusal);
    return 3;
  }
  if (isBusy(error)) {
    writeLine(stderr, { outcome: "failed", code: "SERVICE_BUSY", message: "The service is busy. Please try again." });
    return 5;
  }
  // Which includes a connection lost at COMMIT: `list-ceos` says what was stored.
  logger.error({ err: error }, "The command failed");
  writeLine(stderr, { outcome: "failed", code: "INTERNAL_ERROR", message: "An unexpected error occurred." });
  return 4;
}

/** Runs one command in an open runtime and returns what its result line adds. */
async function execute(
  runtime: ScriptRuntime,
  line: CommandLine,
  { name, email }: Answers,
  companyId: string,
  scriptRunId: string,
): Promise<object> {
  const admin = createIdentityAdmin({ logger: runtime.logger });
  const { user: userId, reason, replace: replaceUserId } = line.values;
  const context = runtime.createContext(companyId, "identity-cli");
  const inUnit = <T>(work: (uow: UnitOfWork) => Promise<T>) => runtime.runInTransactionAs("identity", context, work);
  const platformAdmin: PlatformAdminRecord = {
    operator: line.values.operator,
    hostAccount: os.userInfo().username,
    scriptRunId,
    command: line.command,
    ...(reason === undefined ? {} : { reason }),
  };
  const target = { userId, platformAdmin };

  switch (line.command) {
    case "create-first-ceo":
      return inUnit((uow) => admin.createInitialCeo(uow, { name, email, platformAdmin }));
    case "create-recovery-ceo":
      return inUnit((uow) =>
        admin.createRecoveryCeo(uow, {
          name,
          email,
          platformAdmin,
          ...(replaceUserId === undefined ? {} : { replaceUserId }),
        }),
      );
    case "correct-address":
      await inUnit((uow) => admin.correctInvitedAddress(uow, { ...target, email }));
      return {};
    case "resend-invitation":
      await inUnit((uow) => admin.resendInvitation(uow, target));
      return {};
    case "clear-block":
      await inUnit((uow) => admin.clearSignInBlock(uow, target));
      return {};
    case "deactivate-user":
      return inUnit((uow) => admin.deactivateUserByOperator(uow, target));
    case "reset-two-factor":
      return inUnit((uow) => admin.resetTwoFactorByOperator(uow, target));
    case "list-ceos": {
      const ceos = await inUnit((uow) => admin.listCeos(uow));
      // Field by field: no name and no address is ever printed.
      return {
        ceos: ceos.map(({ userId, status, createdAt, activatedAt }) => ({ userId, status, createdAt, activatedAt })),
      };
    }
    case "two-factor-keys":
      return inUnit((uow) => admin.countTwoFactorKeys(uow));
  }
}

/**
 * Runs one command line and returns the exit code (Phase 1 §5.4 item 7). It reads nothing but
 * `io.env` and `io.stdin`, and never touches the process environment.
 */
export async function run(argv: readonly string[], io: ScriptIo): Promise<number> {
  let logger = createScriptLogger("info", io.stderr);
  let line: CommandLine | undefined;
  let companyId: string;
  let answers: Answers;
  try {
    line = readCommandLine(argv);
    companyId = companyOf(line);
    // Before the questions, so that a mistyped option costs no typing.
    checkOperatorInput({ operator: line.values.operator, reason: line.values.reason });
    answers = await ask(COMMANDS[line.command].question, io);
  } catch (error) {
    return report(error, line?.command, io.stderr, logger);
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
    writeLine(io.stderr, { outcome: "started", command: line.command, companyId, scriptRunId });
    const added = await execute(runtime, line, answers, companyId, scriptRunId);
    writeLine(io.stdout, { outcome: "ok", companyId, scriptRunId, ...added });
    return 0;
  } catch (error) {
    return report(error, line.command, io.stderr, logger);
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
