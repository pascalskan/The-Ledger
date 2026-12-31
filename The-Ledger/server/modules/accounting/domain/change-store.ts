import type { Provider } from "./providers";
import type {
  HeldState,
  LateOutcome,
  Outcome,
  RequestScope,
  RetryMinutes,
  SettledAs,
  SyncMode,
  SyncStatus,
} from "./values";

// What the settings and provider use cases ask of the database. `infrastructure/` answers.

export interface Settings {
  readonly version: number;
  readonly defaultProvider: Provider | null;
  readonly syncMode: SyncMode;
  readonly retryEnabled: boolean;
  readonly retryMinutes: RetryMinutes;
  readonly sendFrom: string | null;
}

export interface EndedRequest {
  readonly requestId: string;
  readonly provider: Provider;
  readonly scope: RequestScope;
  readonly recordCount: number;
}

export interface SettingsRepository<Unit> {
  databaseName(uow: Unit): Promise<string>;
  /** Lock 10a of §4.8, exclusively: settings, a provider switch and a withdrawal take turns. */
  lockProvidersExclusively(uow: Unit): Promise<void>;
  /** The defaults at version 0 while nothing has been saved. */
  read(uow: Unit): Promise<Settings>;
  /** Lock 10a of §4.8, shared: no switch of provider or settings while a row is being written. */
  lockProvidersShared(uow: Unit): Promise<void>;
  write(uow: Unit, settings: Settings, updatedBy: string): Promise<void>;
  enabledProviders(uow: Unit): Promise<readonly Provider[]>;
  setEnabled(uow: Unit, provider: Provider, enabled: boolean, changedBy: string): Promise<void>;
  /** Ends the provider's open requests as `provider_off` and says which they were. */
  endRequestsOfProvider(uow: Unit, provider: Provider): Promise<readonly EndedRequest[]>;
  /** The sweep starts again from this day (UC6-01). With no sweep yet there is nothing to reset. */
  resetSweep(uow: Unit, from: string): Promise<void>;
}

/** A sync row, as much of it as a settings or provider change judges. */
export interface LockedRow {
  readonly syncId: string;
  readonly provider: Provider;
  readonly status: SyncStatus;
  readonly failureCode: string | null;
  readonly needsCheck: boolean;
  readonly excluded: boolean;
  readonly attemptCount: number;
  readonly sendRequestId: string | null;
  readonly nextAttempt: boolean;
  readonly heldState: HeldState;
  readonly heldAmount: string | null;
  readonly heldEntryDate: string | null;
  readonly heldCategory: string | null;
  readonly currentVoided: boolean;
  readonly currentAmount: string;
  readonly currentEntryDate: string;
  readonly currentCategory: string;
  readonly approvedOn: string;
}

export interface AttemptFacts {
  readonly syncId: string;
  readonly attemptId: string;
  readonly outcome: Outcome | null;
  readonly settledAs: SettledAs | null;
  readonly lateOutcome: LateOutcome | null;
}

/** Only what differs from the row. */
export interface RowPatch {
  readonly status?: SyncStatus;
  readonly attemptCount?: number;
  readonly failureCode?: string | null;
  readonly clearRequest?: true;
  readonly queuedNow?: true;
  readonly clearNextAttempt?: true;
  /** In the same statement: these rows hold nothing before and after (§3.3). */
  readonly provider?: Provider;
}

/**
 * The rows that may be touched; the state machine says which are. Both hold nothing, are not `syncing` and
 * carry no flag.
 */
export type Candidates =
  | { readonly kind: "new_default"; readonly provider: Provider }
  | { readonly kind: "send_from_later"; readonly sendFrom: string };

export interface RowRepository<Unit> {
  /** The next rows by `sync_id`, locked `FOR NO KEY UPDATE` (10b of §4.8). */
  lockCandidates(uow: Unit, of: Candidates, after: string | null, limit: number): Promise<readonly LockedRow[]>;
  /** Asked in its own statement, after the rows are locked. */
  attemptsOf(uow: Unit, syncIds: readonly string[]): Promise<readonly AttemptFacts[]>;
  patch(uow: Unit, syncIds: readonly string[], patch: RowPatch): Promise<void>;
}
