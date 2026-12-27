import type { RowLock } from "../domain/repositories";

export const LOCK_STRENGTH = { share: "share", no_key_update: "no key update" } as const satisfies Record<
  RowLock,
  string
>;
