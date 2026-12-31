import type { ClientDocument, ClientDocumentDetail } from "../application/document-portal";
import type { Shareable, StaffShare } from "../application/document-staff";
import type { CompletedUpload, UploadLink } from "../application/document-uploads";

// The document shapes of §4.4 and §6.2, field by field: nothing reaches a body by being on an object.

export const clientDocumentBody = (document: ClientDocument) => ({
  shareId: document.shareId,
  title: document.title,
  category: document.category,
  site: { siteId: document.site.siteId, name: document.site.name },
  job: document.job === null ? null : { jobId: document.job.jobId, title: document.job.title },
  sharedAt: document.sharedAt,
  contentType: document.contentType,
  sizeBytes: document.sizeBytes,
});

export const clientDocumentDetailBody = (document: ClientDocumentDetail) => ({
  ...clientDocumentBody(document),
  workSummary: document.workSummary,
  observations: document.observations.map((o) => ({ type: o.type, description: o.description })),
});

const named = (user: { readonly userId: string; readonly name: string }) => ({ userId: user.userId, name: user.name });

export const staffShareBody = (share: StaffShare) => ({
  shareId: share.shareId,
  kind: share.kind,
  category: share.category,
  title: share.title,
  status: share.status,
  client: { clientId: share.client.clientId, name: share.client.name },
  site: { siteId: share.site.siteId, name: share.site.name },
  job: share.job === null ? null : { jobId: share.job.jobId, title: share.job.title },
  submissionId: share.submissionId,
  uploadId: share.uploadId,
  contentType: share.contentType,
  sizeBytes: share.sizeBytes,
  sharedAt: share.sharedAt,
  sharedBy: named(share.sharedBy),
  revoked: share.revoked === null ? null : { by: named(share.revoked.by), at: share.revoked.at },
  correctedSince: share.correctedSince,
});

export const uploadLinkBody = (link: UploadLink) => ({
  uploadId: link.uploadId,
  url: link.url,
  method: link.method,
  headers: link.headers,
  expiresAt: link.expiresAt,
});

export const uploadBody = (upload: CompletedUpload) => ({
  uploadId: upload.uploadId,
  siteId: upload.siteId,
  jobId: upload.jobId,
  contentType: upload.contentType,
  sizeBytes: upload.sizeBytes,
  keptAsItIs: upload.keptAsItIs,
});

export const shareableBody = (shareable: Shareable) => ({
  hasPortalAccess: shareable.hasPortalAccess,
  uploads: shareable.uploads.map((u) => ({ ...uploadBody(u), uploadedBy: u.uploadedBy, createdAt: u.createdAt })),
  reports: shareable.data.map((report) => ({
    submissionId: report.submissionId,
    submittedAt: report.submittedAt,
    capturedAt: report.capturedAt,
    correctionNo: report.correctionNo,
    workSummary: report.workSummary,
    observations: report.observations.map((o) => ({ lineNo: o.lineNo, type: o.type, description: o.description })),
    photos: report.photos.map((p) => ({ fileId: p.fileId, contentType: p.contentType, byteSize: p.byteSize })),
  })),
});
