import type { NewRow, SweepPatch, SweepRow, SweepSettings } from "./sweep";
import type { Provider } from "./providers";

// What the sweep asks of the database (Phase 6 specification §4.4). `infrastructure/` answers.

/** The two recent passes: of the entries, and of their corrections. */
export type Feed = "records" | "corrections";

/** A keyset position; every time is ISO text to the microsecond. */
export interface Position {
  readonly approvedAt: string;
  readonly id: string;
}

export interface SweepState {
  /** Names the state as it was read: any write since, a reset that changes no value included, ends it. */
  readonly token: string;
  /** Where each recent pass reads from: its cursor, or its watermark less the overlap. */
  readonly recent: Readonly<Record<Feed, Position>>;
  /** Null: the full pass starts again from the beginning. */
  readonly full: Position | null;
}

export interface SweepRepository<Unit> {
  /** Lock 10a of §4.8, shared: no switch of provider or settings while a row is being written. */
  lockProvidersShared(uow: Unit): Promise<void>;
  settings(uow: Unit): Promise<SweepSettings>;
  /** The company's state, made with both watermarks at `sendFrom` if there is none. */
  state(uow: Unit, sendFrom: string): Promise<SweepState>;
  /**
   * Saves where a recent pass is, only if the state is still the one `token` names, and answers the new
   * token; else null. With no cursor the pass ended, and the watermark moves to `reached` if later.
   */
  saveRecent(uow: Unit, feed: Feed, token: string, cursor: Position | null, reached: string | null): Promise<string | null>;
  saveFull(uow: Unit, token: string, cursor: Position | null): Promise<string | null>;
  /** Without a lock. */
  rowsOf(uow: Unit, recordIds: readonly string[]): Promise<readonly SweepRow[]>;
  /** The record's row locked `FOR NO KEY UPDATE`, then read in a new statement. */
  lockRow(uow: Unit, recordId: string): Promise<SweepRow | null>;
  /** Null if another made the record's row first. */
  insert(uow: Unit, row: NewRow): Promise<string | null>;
  update(uow: Unit, syncId: string, patch: SweepPatch): Promise<void>;
  /** A statement of its own, after any other change to the row. */
  moveTo(uow: Unit, syncId: string, provider: Provider): Promise<void>;
}
