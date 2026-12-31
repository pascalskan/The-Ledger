import { z } from "zod";
import {
  LISTED_SITE_STATUSES,
  REQUEST_STATUSES,
  REQUEST_TYPES,
  VISIBLE_JOB_STATUSES,
} from "../application/client-reads";
import { SHARE_CATEGORIES } from "../application/document-portal";

// Every answer a signed-in client gets, one strict schema for each route, its fields in the order of
// the table of §4.4. A field that is not here never leaves: the router refuses to send it.

const text = z.string();
const id = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const site = z.strictObject({
  siteId: id,
  name: text,
  address: z.strictObject({ street: text, city: text, postcode: text, country: text }),
  siteType: text,
  status: z.enum(LISTED_SITE_STATUSES),
});

const jobShape = {
  jobId: id,
  title: text,
  site: z.strictObject({ siteId: id, name: text }),
  scheduledDate: date,
  scheduledEndDate: date.nullable(),
  status: z.enum(VISIBLE_JOB_STATUSES),
  summary: text.nullable(),
  managerName: text.nullable(),
};
const job = z.strictObject(jobShape);

const jobDetail = z.strictObject({
  ...jobShape,
  crew: z.array(z.strictObject({ name: text.nullable(), role: text.nullable(), onSite: z.boolean() })),
  milestones: z.array(
    z.strictObject({ title: text, status: text, targetDate: date.nullable(), completedDate: date.nullable() }),
  ),
  deliverables: z.array(z.strictObject({ title: text, status: text, issuedDate: date.nullable() })),
});

// Times are checked as they leave, so as the text of the body.
const time = z.string().datetime();
const requestShape = {
  requestId: id,
  type: z.enum(REQUEST_TYPES),
  subject: text,
  site: z.strictObject({ siteId: id, name: text }).nullable(),
  job: z.strictObject({ jobId: id, title: text }).nullable(),
  status: z.enum(REQUEST_STATUSES),
  submittedAt: time,
  resolutionNote: text.nullable(),
  declineReason: text.nullable(),
  resolvedAt: time.nullable(),
  declinedAt: time.nullable(),
};
const requestDetailShape = { ...requestShape, details: text };

const count = z.number().int().nonnegative();

const documentShape = {
  shareId: id,
  title: text,
  category: z.enum(SHARE_CATEGORIES),
  site: z.strictObject({ siteId: id, name: text }),
  job: z.strictObject({ jobId: id, title: text }).nullable(),
  sharedAt: time,
  contentType: z.enum(["application/pdf", "image/jpeg", "image/png"]).nullable(),
  sizeBytes: count.nullable(),
};
const document = z.strictObject(documentShape);
const documentDetail = z.strictObject({
  ...documentShape,
  workSummary: text.nullable(),
  observations: z.array(z.strictObject({ type: text, description: text })),
});
const pagination = z.strictObject({ nextCursor: text.nullable(), hasMore: z.boolean(), limit: count });
const one = <T extends z.ZodTypeAny>(data: T) => z.strictObject({ data });
const page = <T extends z.ZodTypeAny>(item: T) => z.strictObject({ data: z.array(item), pagination });

export const PORTAL_RESPONSE_SCHEMAS = Object.freeze({
  "GET /me": one(
    z.strictObject({
      company: z.strictObject({ name: text, contactEmail: text.nullable(), contactPhone: text.nullable() }),
      emergencyAvailable: z.boolean(),
      account: z.strictObject({ email: text, contactName: text }),
      client: z.strictObject({ name: text }),
    }),
  ),
  "GET /dashboard": one(
    z.strictObject({
      sites: count,
      jobs: z.strictObject({ scheduled: count, active: count, pending_closure: count, closed: count }),
      openRequests: count,
      nextJobs: z.array(job),
      latestDocuments: z.array(document),
    }),
  ),
  "GET /sites": page(site),
  "GET /sites/:siteId": one(site),
  "GET /jobs": page(job),
  "GET /jobs/:jobId": one(jobDetail),
  "GET /documents": page(document),
  "GET /documents/:shareId": one(documentDetail),
  "POST /documents/:shareId/download": one(z.strictObject({ url: text, expiresAt: time })),
  "GET /requests": page(z.strictObject(requestShape)),
  "GET /requests/:requestId": one(z.strictObject(requestDetailShape)),
  // An emergency's answer also holds the company's number.
  "POST /requests": one(z.strictObject({ ...requestDetailShape, companyPhone: text.nullable().optional() })),
});

export type PortalRoute = keyof typeof PORTAL_RESPONSE_SCHEMAS;
