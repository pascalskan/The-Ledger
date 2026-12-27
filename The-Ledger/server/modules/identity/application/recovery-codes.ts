import { randomBytes } from "node:crypto";
import type { UnitOfWork } from "../../../platform";
import { AUDIT_TYPES } from "../domain/catalogue";
import { RECOVERY_CODE_BYTES, RECOVERY_CODE_COUNT, RecoveryCode } from "../domain/recovery-code";
import { recordTwoFactorChange } from "./codes";
import { sha256, type IdentityDependencies } from "./context";

/** Ten new codes. The answer is shown once; only hashes are stored. */
export async function makeRecoveryCodes(
  deps: IdentityDependencies,
  uow: UnitOfWork,
  userId: string,
  now: Date,
): Promise<RecoveryCode[]> {
  await deps.twoFactor.revokeRecoveryCodes(uow, userId, now);
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () =>
    RecoveryCode.fromRandom(randomBytes(RECOVERY_CODE_BYTES)),
  );
  await deps.twoFactor.insertRecoveryCodes(uow, userId, codes.map((code) => sha256(code.reveal())));
  return codes;
}

/** Uses the code up, with its entry and event. False, with nothing written, for any other text. */
export async function spendRecoveryCode(
  deps: IdentityDependencies,
  uow: UnitOfWork,
  userId: string,
  raw: unknown,
  now: Date,
): Promise<boolean> {
  const code = RecoveryCode.parse(raw);
  if (code === null || !(await deps.twoFactor.useRecoveryCode(uow, userId, sha256(code.reveal()), now))) return false;
  await uow.audit.append({
    entryType: AUDIT_TYPES.recoveryCodeUsed,
    sourceObjectType: "User",
    sourceObjectId: userId,
    metadata: { remaining: await deps.twoFactor.countRecoveryCodes(uow, userId) },
  });
  await recordTwoFactorChange(uow, userId, "recovery_code_used");
  return true;
}
