import type { RequestStatus, RequestType } from "./request";

// What the request use cases ask of the store. Every method answers for the company of the unit's
// context only; ids arrive checked.

export interface RequestRecord {
  readonly requestId: string;
  readonly requestKey: string;
  readonly clientId: string;
  readonly accountId: string;
  readonly type: RequestType;
  readonly subject: string;
  readonly details: string;
  readonly siteId: string | null;
  readonly jobId: string | null;
  /** As stored: a resolved request is read as closed later (`statusAt`). */
  readonly status: RequestStatus;
  readonly submittedAt: Date;
  /** `submittedAt` to the microsecond, for a page's start. */
  readonly position: string;
  readonly acknowledgedBy: string | null;
  readonly acknowledgedAt: Date | null;
  readonly startedBy: string | null;
  readonly startedAt: Date | null;
  readonly resolvedBy: string | null;
  readonly resolvedAt: Date | null;
  readonly resolutionNote: string | null;
  readonly declinedBy: string | null;
  readonly declinedAt: Date | null;
  readonly declineReason: string | null;
  readonly closedBy: string | null;
  readonly closedAt: Date | null;
  readonly resultingJobId: string | null;
  readonly linkedBy: string | null;
  readonly linkedAt: Date | null;
}

export interface NewRequest {
  readonly requestKey: string;
  readonly clientId: string;
  readonly accountId: string;
  readonly type: RequestType;
  readonly subject: string;
  readonly details: string;
  readonly siteId: string | null;
  readonly jobId: string | null;
}

export interface RequestChanges {
  readonly status?: RequestStatus;
  readonly acknowledged?: Stamp;
  readonly started?: Stamp;
  readonly resolved?: Stamp & { readonly note: string };
  readonly declined?: Stamp & { readonly reason: string };
  readonly closed?: Stamp;
  readonly linked?: Stamp & { readonly jobId: string };
}

export interface Stamp {
  readonly by: string;
  readonly at: Date;
}

export interface RequestPosition {
  readonly position: string;
  readonly requestId: string;
}

export interface StaffRequestFilter {
  /** Null is every request; otherwise those routed to a manager of these jobs and sites. */
  readonly managed: { readonly jobIds: readonly string[]; readonly siteIds: readonly string[] } | null;
  readonly status: RequestStatus | null;
  readonly escalated: boolean | null;
  /** The moment status and escalation are worked out for. */
  readonly now: Date;
}

export interface RequestRepository<Uow> {
  /** `requested_at` is the database's. */
  insert(uow: Uow, request: NewRequest): Promise<string>;
  find(uow: Uow, requestId: string): Promise<RequestRecord | null>;
  /** `FOR NO KEY UPDATE`. */
  lock(uow: Uow, requestId: string): Promise<RequestRecord | null>;
  findByKey(uow: Uow, clientId: string, requestKey: string): Promise<RequestRecord | null>;
  /** The client's requests of the last 24 hours, the first of them, and those still `open`. */
  usage(uow: Uow, clientId: string): Promise<{ lastDay: number; firstOfDay: Date | null; open: number }>;
  update(uow: Uow, requestId: string, changes: RequestChanges): Promise<boolean>;
  /** Those that name no site or one in scope (§4.4), newest first. */
  listForClient(
    uow: Uow,
    clientId: string,
    siteIds: "all" | readonly string[],
    jobId: string | null,
    after: RequestPosition | null,
    limit: number,
  ): Promise<RequestRecord[]>;
  countOpen(uow: Uow, clientId: string, siteIds: "all" | readonly string[]): Promise<number>;
  listForStaff(
    uow: Uow,
    filter: StaffRequestFilter,
    after: RequestPosition | null,
    limit: number,
  ): Promise<RequestRecord[]>;
  /** The `client_switch_offs` of the account's session if it is neither revoked nor expired, else null. */
  liveSession(uow: Uow, accountId: string, sessionId: string): Promise<number | null>;
  readNow(uow: Uow): Promise<Date>;
}
