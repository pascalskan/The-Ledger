import type { Logger, UnitOfWork } from "../../platform";
import * as operator from "./application/operator";
import { createCoreDependencies } from "./dependencies";

// The system operator's side of the module (Phase 2 spec §4.10). Imported only by the scripts and
// by test files, and never re-exported by index.ts. Every use case but `checkFirstCeoInput` needs
// a script runtime's own context, and each runs in the caller's unit, bound to this module.

export function createIdentityAdmin({ logger }: { readonly logger: Logger }) {
  const deps = createCoreDependencies(logger);
  return {
    createInitialCeo: (uow: UnitOfWork, input: operator.NewCeoInput) => operator.createInitialCeo(deps, uow, input),
    createRecoveryCeo: (uow: UnitOfWork, input: operator.NewCeoInput & { readonly replaceUserId?: string }) =>
      operator.createRecoveryCeo(deps, uow, input),
    correctInvitedAddress: (uow: UnitOfWork, input: operator.OperatorTarget & { readonly email: string }) =>
      operator.correctInvitedAddress(deps, uow, input),
    resendInvitation: (uow: UnitOfWork, input: operator.OperatorTarget) =>
      operator.resendInvitationByOperator(deps, uow, input),
    listCeos: async (uow: UnitOfWork) => operator.listCeos(deps, uow),
    clearSignInBlock: (uow: UnitOfWork, input: operator.OperatorTarget) => operator.clearSignInBlock(deps, uow, input),
    deactivateUserByOperator: (uow: UnitOfWork, input: operator.OperatorTarget) =>
      operator.deactivateUserByOperator(deps, uow, input),
    resetTwoFactorByOperator: (uow: UnitOfWork, input: operator.OperatorTarget) =>
      operator.resetTwoFactorByOperator(deps, uow, input),
    countTwoFactorKeys: (uow: UnitOfWork) => operator.countTwoFactorKeys(deps, uow),
  };
}

export {
  checkAddress,
  checkFirstCeoInput,
  checkOperatorInput,
  CompanyNotFoundError,
  type NewCeoInput,
  type OperatorTarget,
  type PlatformAdminRecord,
} from "./application/operator";
export {
  InvalidValueError,
  LastActiveCeoError,
  NotACeoError,
  NotInvitedError,
  RefusedError,
  UserDeactivatedError,
} from "./domain/errors";
