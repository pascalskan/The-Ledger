import { InvalidValueError } from "../domain/errors";
import { OperatorIdentity, type ScriptCommand } from "../domain/operator-identity";

// Who ran the script, as the use cases read it and the audit entry records it (§4.4, §8.2).

export interface OperatorInput {
  readonly name: string;
  readonly hostAccount: string;
  readonly scriptRunId: string;
  readonly command: ScriptCommand;
}

/** The audit entry records the command, so it may only say what was run. */
export function readOperator(input: OperatorInput, command: ScriptCommand): OperatorIdentity {
  const operator = new OperatorIdentity(input);
  if (operator.command !== command) {
    throw new InvalidValueError("command", "format", "The command is not valid.");
  }
  return operator;
}

/** The one reserved metadata key, so a read surface can hide it all with one rule. */
export function platformAdmin(operator: OperatorIdentity, reason?: string) {
  return {
    platformAdmin: {
      operator: operator.name,
      hostAccount: operator.hostAccount,
      scriptRunId: operator.scriptRunId,
      command: operator.command,
      ...(reason === undefined ? {} : { reason }),
    },
  };
}
