import type pg from "pg";
import type { TypeCatalogue } from "../audit/catalogue";
import type { ExecutionContext } from "../context/execution-context";

// The state shared by every view of one unit of work (Phase 0 spec §4.4). A unit has one
// transaction, one context and one poison flag; `adopt` creates another view of the SAME
// state bound to another module (R3-10).

export type PoisonKind = "audit" | "outbox" | "human" | "forbidden" | "integrity";

export interface UnitPoison {
  readonly kind: PoisonKind;
  /** The first failure. Later failures do not replace it. */
  readonly cause: unknown;
}

/** What the guarded transaction needs, whether or not the unit has a company. */
export interface GuardedState {
  /** The transaction's client, reached only through the closed-checking proxy. */
  readonly client: pg.PoolClient;
  closed: boolean;
  poison: UnitPoison | undefined;
  /** Calls of `lockAndConfirm` that have not settled: the unit cannot commit over one (§4.11.5). */
  unsettled: number;
}

export interface UnitState extends GuardedState {
  readonly context: ExecutionContext;
  readonly auditCatalogue: TypeCatalogue;
  readonly eventCatalogue: TypeCatalogue;
}

/** Records the first failure only. */
export function poisonUnit(state: GuardedState, kind: PoisonKind, cause: unknown): void {
  state.poison ??= { kind, cause };
}
