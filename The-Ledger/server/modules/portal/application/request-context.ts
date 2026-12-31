import type { RunInTransaction, UnitOfWork, UserAuthorityPort } from "../../../platform";
import type { AccountRepository } from "../domain/repositories";
import type { RequestRecord, RequestRepository } from "../domain/request-repository";
import { statusAt, type RequestStatus } from "../domain/request";

// What the request use cases share (Phase 6a §3.4, §5.2, §5.3).

export interface RequestDependencies {
  readonly run: RunInTransaction;
  readonly authority: UserAuthorityPort;
  readonly accounts: AccountRepository<UnitOfWork>;
  readonly requests: RequestRepository<UnitOfWork>;
}

export const readAs = (request: RequestRecord, now: Date): RequestStatus =>
  statusAt(request.status, request.resolvedAt, now);

/** The entry and event of anything done to a request: its ids, never its text. */
export const auditRequest = (
  uow: UnitOfWork,
  request: Pick<RequestRecord, "requestId" | "clientId" | "jobId" | "siteId">,
  entry: Omit<
    Parameters<UnitOfWork["audit"]["append"]>[0],
    "sourceObjectType" | "sourceObjectId" | "clientId" | "jobId" | "siteId"
  >,
) =>
  uow.audit.append({
    ...entry,
    sourceObjectType: "ClientRequest",
    sourceObjectId: request.requestId,
    clientId: request.clientId,
    ...(request.jobId === null ? {} : { jobId: request.jobId }),
    ...(request.siteId === null ? {} : { siteId: request.siteId }),
  });

export const requestEvent = (
  uow: UnitOfWork,
  eventType: string,
  request: Pick<RequestRecord, "requestId" | "clientId" | "type" | "jobId" | "siteId">,
  more: Readonly<Record<string, string>> = {},
) =>
  uow.events.record({
    eventType,
    sourceObjectType: "ClientRequest",
    sourceObjectId: request.requestId,
    payload: {
      requestId: request.requestId,
      clientId: request.clientId,
      type: request.type,
      ...(request.siteId === null ? {} : { siteId: request.siteId }),
      ...(request.jobId === null ? {} : { jobId: request.jobId }),
      ...more,
    },
  });
