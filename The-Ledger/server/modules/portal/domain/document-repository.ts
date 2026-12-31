import type { ShareCategory, ShareKind, ShareLine } from "./document";

// The shares of §3.3 and their lines. A share is a copy: nothing here changes one but its revocation.

export interface NewShare {
  readonly clientId: string;
  readonly siteId: string;
  readonly jobId: string;
  readonly kind: ShareKind;
  readonly category: ShareCategory;
  readonly title: string;
  readonly reportSubmissionId: string;
  readonly sourceFileId: string | null;
  readonly correctionNo: number | null;
  readonly workSummary: string | null;
  readonly storageKey: string | null;
  readonly contentType: string | null;
  readonly sizeBytes: number | null;
  readonly sharedBy: string;
}

export interface ShareRecord extends Omit<NewShare, "jobId" | "reportSubmissionId"> {
  readonly shareId: string;
  readonly jobId: string | null;
  readonly reportSubmissionId: string | null;
  readonly status: "active" | "revoked";
  readonly sharedAt: Date;
  /** `sharedAt` as a cursor writes it, to the microsecond. */
  readonly position: string;
  readonly revokedBy: string | null;
  readonly revokedAt: Date | null;
}

export interface SharePosition {
  readonly position: string;
  readonly shareId: string;
}

/** What of one client an account reaches: active shares only, of the sites given. */
export interface ClientShares {
  readonly clientId: string;
  readonly siteIds: "all" | readonly string[];
}

export interface ShareRepository<Uow> {
  insert(uow: Uow, share: NewShare): Promise<string>;
  /** Of a summary share made in this unit. */
  insertLines(uow: Uow, shareId: string, lines: readonly ShareLine[]): Promise<void>;
  find(uow: Uow, shareId: string): Promise<ShareRecord | null>;
  /** The row locked. */
  lock(uow: Uow, shareId: string): Promise<ShareRecord | null>;
  revoke(uow: Uow, shareId: string, revokedBy: string): Promise<void>;
  lines(uow: Uow, shareId: string): Promise<ShareLine[]>;
  /** Newest first. `managedJobIds` null: every share. */
  listForStaff(
    uow: Uow,
    filter: { readonly managedJobIds: readonly string[] | null; readonly jobId: string | null; readonly siteId: string | null },
    after: SharePosition | null,
    limit: number,
  ): Promise<ShareRecord[]>;
  listForClient(
    uow: Uow,
    client: ClientShares,
    filter: { readonly siteId: string | null; readonly jobId: string | null; readonly category: ShareCategory | null },
    after: SharePosition | null,
    limit: number,
  ): Promise<ShareRecord[]>;
  findForClient(uow: Uow, client: ClientShares, shareId: string): Promise<ShareRecord | null>;
}
