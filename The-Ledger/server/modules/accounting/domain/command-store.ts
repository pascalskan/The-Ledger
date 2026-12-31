import type { Provider } from "./providers";
import type { SendRequest, SyncRowStore } from "./sync-row-store";
import type { RequestScope, SettledAs } from "./values";

// What the CEO's commands on requests and rows ask of the database (Phase 6 specification §5, UC6-05 to
// 09). `infrastructure/` answers.

export interface NewRequest {
  readonly requestId: string;
  readonly provider: Provider;
  readonly requestedBy: string;
  readonly scope: RequestScope;
  readonly recordCount: number;
  readonly recordIds: readonly string[] | null;
}

export interface RequestKey {
  readonly createdAt: string;
  readonly requestId: string;
}

export interface CommandRepository<Unit> extends SyncRowStore<Unit> {
  settle(uow: Unit, attemptId: string, settledAs: SettledAs, settledBy: string): Promise<void>;

  request(uow: Unit, requestId: string): Promise<SendRequest | null>;
  /** Null if the id is taken. */
  insertRequest(uow: Unit, request: NewRequest): Promise<SendRequest | null>;
  requests(uow: Unit, after: RequestKey | null, limit: number): Promise<readonly SendRequest[]>;
  /** How many rows of the provider are waiting to go. */
  countWaiting(uow: Unit, provider: Provider): Promise<number>;
}
