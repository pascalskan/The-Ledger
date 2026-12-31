import { z } from "zod";
import { LISTED_SITE_STATUSES, VISIBLE_JOB_STATUSES } from "../application/client-reads";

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

const count = z.number().int().nonnegative();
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
      nextJobs: z.array(job),
    }),
  ),
  "GET /sites": page(site),
  "GET /sites/:siteId": one(site),
  "GET /jobs": page(job),
  "GET /jobs/:jobId": one(jobDetail),
});

export type PortalRoute = keyof typeof PORTAL_RESPONSE_SCHEMAS;
