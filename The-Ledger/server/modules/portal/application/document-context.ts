import type { FileStorage, ModuleDeps, RunInTransaction, UnitOfWork, UserAuthorityPort } from "../../../platform";
import type { ShareRecord, ShareRepository } from "../domain/document-repository";
import type { AccountRepository } from "../domain/repositories";
import type { Clients } from "./context";

// What the document use cases share (Phase 6a §3.3, §4.5).

export interface DocumentDependencies {
  readonly run: RunInTransaction;
  readonly authority: UserAuthorityPort;
  readonly accounts: AccountRepository<UnitOfWork>;
  readonly clients: Pick<Clients, "read">;
  readonly shares: ShareRepository<UnitOfWork>;
  readonly storage: FileStorage;
  readonly logger: ModuleDeps["logger"];
}

/** The entry of anything done to a share: ids and codes, never its title or text. */
export const auditShare = (
  uow: UnitOfWork,
  share: Pick<ShareRecord, "shareId" | "clientId" | "siteId" | "jobId">,
  entry: Omit<
    Parameters<UnitOfWork["audit"]["append"]>[0],
    "sourceObjectType" | "sourceObjectId" | "clientId" | "jobId" | "siteId"
  >,
) =>
  uow.audit.append({
    ...entry,
    sourceObjectType: "DocumentShare",
    sourceObjectId: share.shareId,
    clientId: share.clientId,
    siteId: share.siteId,
    ...(share.jobId === null ? {} : { jobId: share.jobId }),
  });

/** What an entry records of a share: §8's kind, category, source ids and correction number. */
export const shareFacts = (
  share: Pick<ShareRecord, "kind" | "category" | "reportSubmissionId" | "sourceFileId" | "uploadId" | "correctionNo">,
) => ({
  kind: share.kind,
  category: share.category,
  ...(share.reportSubmissionId === null ? {} : { submissionId: share.reportSubmissionId }),
  ...(share.sourceFileId === null ? {} : { fileId: share.sourceFileId }),
  ...(share.uploadId === null ? {} : { uploadId: share.uploadId }),
  ...(share.correctionNo === null ? {} : { correctionNo: share.correctionNo }),
});

export const shareEvent = (
  uow: UnitOfWork,
  eventType: string,
  share: Pick<ShareRecord, "shareId" | "clientId" | "jobId" | "kind">,
) =>
  uow.events.record({
    eventType,
    sourceObjectType: "DocumentShare",
    sourceObjectId: share.shareId,
    payload: {
      shareId: share.shareId,
      clientId: share.clientId,
      kind: share.kind,
      ...(share.jobId === null ? {} : { jobId: share.jobId }),
    },
  });
