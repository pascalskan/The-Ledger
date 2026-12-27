// What the API layer needs of the domain to answer a refusal: api/ imports application/ only.

export {
  InvalidValueError,
  LastActiveCeoError,
  NotArchivedError,
  NotInvitedError,
  OperatorOnlyError,
  RefusedError,
  UserDeactivatedError,
  type RefusalCode,
} from "../domain/errors";
export type { DoctrineRole } from "../domain/user";
