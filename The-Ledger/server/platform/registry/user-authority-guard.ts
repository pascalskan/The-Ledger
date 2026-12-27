import { unitStateOf, type UnitOfWork } from "../db/unit-of-work";
import { poisonUnit } from "../db/unit-state";
import type { PlatformRole } from "../context/execution-context";
import { ForbiddenError } from "../errors/app-error";
import { ForgedContextError, UnitOfWorkClosedError, UnitOfWorkIntegrityError } from "../errors/platform-errors";
import type { UserAuthorityPort } from "./platform-ports";

// PA2-03, Phase 0 spec §4.11.5: the platform's own protection of `lockAndConfirm`, which is not
// `humanOnly` and so lacks that wrapper's poisoning. A call that does not confirm leaves a unit that
// cannot commit, whether or not the caller catches the error; a unit also cannot commit while a call
// is unsettled (unit-of-work.ts).

export function guardUserAuthority(port: UserAuthorityPort): UserAuthorityPort {
  async function confirm(uow: UnitOfWork, roles: readonly PlatformRole[]): Promise<void> {
    const state = unitStateOf(uow);
    if (state === undefined) throw new ForgedContextError("The unit of work was not created by the platform");
    if (state.closed) throw new UnitOfWorkClosedError();
    state.unsettled += 1;
    try {
      await port.lockAndConfirm(uow, roles);
    } catch (error) {
      if (error instanceof ForbiddenError) {
        poisonUnit(state, "forbidden", error);
      } else {
        // Not a refusal, but the user was not confirmed either.
        poisonUnit(state, "integrity", new UnitOfWorkIntegrityError("the acting user was not confirmed", { cause: error }));
      }
      throw error;
    } finally {
      state.unsettled -= 1;
    }
  }

  return Object.freeze({
    check: port.check,
    lockAndConfirm(uow: UnitOfWork, roles: readonly PlatformRole[]) {
      const call = confirm(uow, roles);
      // On the very promise the caller gets: a call that was not awaited and then fails must not
      // reach the crash handlers as an unhandled rejection.
      call.catch(() => undefined);
      return call;
    },
  });
}
