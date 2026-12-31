import type { ClientRequest, ClientRequestDetail, Submitted } from "../application/request-portal";
import type { StaffRequest, StaffRequestDetail, Taken } from "../application/request-staff";

// The request shapes of §4.4 and §6.2, field by field: nothing reaches a body by being on an object.

const site = (value: { readonly siteId: string; readonly name: string } | null) =>
  value === null ? null : { siteId: value.siteId, name: value.name };
const job = (value: { readonly jobId: string; readonly title: string } | null) =>
  value === null ? null : { jobId: value.jobId, title: value.title };

export const clientRequestBody = (request: ClientRequest) => ({
  requestId: request.requestId,
  type: request.type,
  subject: request.subject,
  site: site(request.site),
  job: job(request.job),
  status: request.status,
  submittedAt: request.submittedAt,
  resolutionNote: request.resolutionNote,
  declineReason: request.declineReason,
  resolvedAt: request.resolvedAt,
  declinedAt: request.declinedAt,
});

export const clientRequestDetailBody = (request: ClientRequestDetail) => ({
  ...clientRequestBody(request),
  details: request.details,
});

/** An emergency's answer also holds the number to show. */
export const submittedBody = ({ request, companyPhone }: Submitted) => ({
  ...clientRequestDetailBody(request),
  ...(companyPhone === undefined ? {} : { companyPhone }),
});

export const staffRequestBody = (request: StaffRequest) => ({
  requestId: request.requestId,
  type: request.type,
  subject: request.subject,
  status: request.status,
  escalated: request.escalated,
  submittedAt: request.submittedAt,
  client: { clientId: request.client.clientId, name: request.client.name },
  site: site(request.site),
  job: job(request.job),
  routedTo: request.routedTo === null ? null : { userId: request.routedTo.userId, name: request.routedTo.name },
});

const taken = (value: Taken | null) =>
  value === null ? null : { by: { userId: value.by.userId, name: value.by.name }, at: value.at };

export const staffRequestDetailBody = (request: StaffRequestDetail) => ({
  ...staffRequestBody(request),
  details: request.details,
  contactName: request.contactName,
  acknowledged: taken(request.acknowledged),
  started: taken(request.started),
  resolved: request.resolved === null ? null : { ...taken(request.resolved)!, note: request.resolved.note },
  declined: request.declined === null ? null : { ...taken(request.declined)!, reason: request.declined.reason },
  closed: taken(request.closed),
  linked: request.linked === null ? null : { ...taken(request.linked)!, job: job(request.linked.job) },
});
