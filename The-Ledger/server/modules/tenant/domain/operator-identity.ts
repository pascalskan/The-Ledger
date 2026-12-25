import { InvalidValueError } from "./errors";
import { cleanText, forbiddenCharactersError, hasForbiddenCharacters, isLongerThan } from "./text-rule";

// Who ran the script (Phase 1 spec §4.1, §4.4). Goes into audit metadata only, never into an
// event or a log line. The name is self-declared.

export const SCRIPT_COMMANDS = [
  "provision",
  "suspend",
  "reactivate",
  "terminate",
  "change-plan",
  "show",
] as const;
export type ScriptCommand = (typeof SCRIPT_COMMANDS)[number];

const OPERATOR_MAX = 100;
const HOST_ACCOUNT_MAX = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class OperatorIdentity {
  readonly name: string;
  readonly hostAccount: string;
  readonly scriptRunId: string;
  readonly command: ScriptCommand;

  constructor(input: { name: string; hostAccount: string; scriptRunId: string; command: ScriptCommand }) {
    this.name = cleanText("operator", input.name, OPERATOR_MAX);
    if (!/^[A-Za-z0-9 ._@'-]+$/.test(this.name)) {
      throw new InvalidValueError(
        "operator",
        "format",
        "The operator name may use only letters, numbers, spaces and the characters . _ @ ' -",
      );
    }
    if (typeof input.hostAccount !== "string" || isLongerThan(input.hostAccount, HOST_ACCOUNT_MAX)) {
      throw new InvalidValueError("hostAccount", "too_long", "The host account name is too long.");
    }
    // Supplied by the operating system, so kept exactly as given; only characters the audit entry
    // could not store faithfully are refused.
    if (hasForbiddenCharacters(input.hostAccount)) throw forbiddenCharactersError("hostAccount");
    this.hostAccount = input.hostAccount;
    if (!UUID.test(input.scriptRunId)) {
      throw new InvalidValueError("scriptRunId", "format", "The script run identifier is not valid.");
    }
    this.scriptRunId = input.scriptRunId;
    if (!SCRIPT_COMMANDS.includes(input.command)) {
      throw new InvalidValueError("command", "format", "The command is not valid.");
    }
    this.command = input.command;
    Object.freeze(this);
  }
}
