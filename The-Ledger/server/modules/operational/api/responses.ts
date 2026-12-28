import type { Response } from "express";
import { z } from "zod";

// The shapes of §6.3. Every body passes its schema on the way out, and each is strict: a key that is
// not listed fails the request instead of being sent. A PM's schema has no key for a rate.

const time = z.date().transform((at) => at.toISOString());
const text = z.string();
const maybe = text.nullable();

const personRef = z.strictObject({ userId: text, displayName: text, archived: z.boolean() });
const address = z.strictObject({ street: text, city: text, postcode: text, country: text });

export const client = z.strictObject({
  clientId: text,
  name: text,
  status: text,
  email: maybe,
  phone: maybe,
  billingAddress: maybe,
  paymentTermsDays: z.number().nullable(),
  mayChange: z.boolean(),
  createdAt: time,
  updatedAt: time,
});

export const previousAddress = z.union([
  z.strictObject({ billingAddress: text, replacedAt: time, replacedBy: personRef }),
  z.strictObject({ address, replacedAt: time, replacedBy: personRef }),
]);

export const siteContact = z.strictObject({
  contactId: text,
  kind: text,
  name: text,
  role: maybe,
  phone: maybe,
  email: maybe,
  removedAt: time.nullable(),
});

export const site = z.strictObject({
  siteId: text,
  clientId: text,
  name: text,
  address,
  siteType: text,
  status: text,
  assignedPm: personRef.nullable(),
  accessNotes: maybe,
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  archivedAt: time.nullable(),
  createdAt: time,
  updatedAt: time,
});

/** The single-site read alone carries the contacts. */
export const siteWithContacts = site.extend({ contacts: z.array(siteContact) });

const jobItem = { jobId: text, title: text, description: maybe, status: text, removedAt: time.nullable() };
export const milestone = z.strictObject({ milestoneId: text, ...jobItem, targetDate: maybe, completedDate: maybe });
export const deliverable = z.strictObject({ deliverableId: text, ...jobItem, issuedDate: maybe });

const workerOfPm = z.strictObject({
  userId: text,
  displayName: text,
  archived: z.boolean(),
  profileLabel: maybe,
  classification: text,
});
const workerOfCeo = workerOfPm.extend({ baseRate: text, rateCurrency: text });

/** By the caller's role: anyone but a CEO gets the shape with no rate. */
export const workerFor = (role: string) => (role === "ceo" ? workerOfCeo : workerOfPm);

export const profileRef = z.strictObject({ userId: text, displayName: text, profileLabel: maybe });
export const workerSelf = z.strictObject({ profileLabel: maybe });

const day = text;
const overdue = z.boolean();

export const job = z.strictObject({
  jobId: text,
  title: text,
  description: maybe,
  status: text,
  scheduledDate: day,
  scheduledEndDate: day.nullable(),
  clientId: text,
  clientName: text,
  siteId: text,
  siteName: text,
  siteAddress: address,
  assignedPm: personRef,
  completedAt: time.nullable(),
  closedAt: time.nullable(),
  closedBy: personRef.nullable(),
  closureNotes: maybe,
  cancelledAt: time.nullable(),
  cancellationReason: maybe,
  createdAt: time,
  updatedAt: time,
});

export const clash = z.strictObject({
  workerId: text,
  jobId: text,
  title: text,
  siteName: text,
  scheduledDate: day,
  scheduledEndDate: day.nullable(),
  assignedPm: personRef,
});

export const scheduleEntry = z.strictObject({
  jobId: text,
  title: text,
  status: text,
  scheduledDate: day,
  scheduledEndDate: day.nullable(),
  overdue,
  siteId: text,
  siteName: text,
  siteAddress: address,
  assignedPm: personRef,
  crew: z.array(personRef),
  conflicts: z.array(clash),
});

const assignmentOfPm = z.strictObject({
  assignmentId: text,
  jobId: text,
  worker: personRef,
  assignedAt: time,
  removedAt: time.nullable(),
  itemsUntil: time.nullable(),
});
const assignmentOfCeo = assignmentOfPm.extend({ overrideRate: maybe, rateCurrency: maybe });

/** By the caller's role: anyone but a CEO gets the shape with no rate. */
export const assignmentFor = (role: string) => (role === "ceo" ? assignmentOfCeo : assignmentOfPm);

export const workerJob = z.strictObject({
  jobId: text,
  title: text,
  status: text,
  scheduledDate: day,
  scheduledEndDate: day.nullable(),
  overdue,
  siteAddress: address,
  accessNotes: maybe,
  siteContacts: z.array(z.strictObject({ kind: text, name: text, role: maybe, phone: maybe, email: maybe })),
});

export const graceJob = z.strictObject({ jobId: text, title: text, itemsUntil: time });

const requestShape = {
  requestId: text,
  jobId: text,
  jobTitle: text,
  requestedBy: personRef,
  requestedAt: time,
  status: text,
  blocker: maybe,
  decidedBy: personRef.nullable(),
  decidedAt: time.nullable(),
  decisionNote: maybe,
};

export const limitLift = z.strictObject({ liftId: text, userId: text, liftedBy: personRef, liftedAt: time });

/** The amount asked, never a rate in force. */
export const rateRequest = z.strictObject({
  ...requestShape,
  kind: text,
  worker: personRef,
  amount: text,
  currency: text,
  note: maybe,
});
/** The CEO's single read. */
export const rateRequestForCeo = rateRequest.extend({
  current: z.strictObject({
    normalRateId: text,
    normalRate: text,
    specialRateRowId: maybe,
    specialRate: maybe,
  }),
});

export const cancellationRequest = z.strictObject({ ...requestShape, reason: text });
const count = z.number();
export const cancellationRequestForCeo = cancellationRequest.extend({
  current: z.strictObject({
    jobStatus: text,
    shiftsInProgress: count,
    losses: z.array(z.strictObject({ submissionId: text, type: text })),
    pending: z.strictObject({ timesheet: count, report: count, expense: count }),
    unacknowledgedIssues: z.array(text),
  }),
});

const whole = z.number();
const maybeTime = time.nullable();

/** A shift as the CEO and a PM read it: no rate. */
export const shift = z.strictObject({
  shiftId: text,
  jobId: text,
  assignmentId: text,
  assignedAt: time,
  worker: personRef,
  status: text,
  startedAt: time,
  endedAt: maybeTime,
  breakMinutes: whole,
  notes: maybe,
  deviceId: maybe,
  offlineQueued: z.boolean(),
  startReceivedAt: time,
  endReceivedAt: maybeTime,
  pmClosed: z.boolean(),
  pmClosedBy: personRef.nullable(),
  pmCloseReason: maybe,
  recordedBy: personRef,
});

export const heldRecord = z.strictObject({
  shiftId: text,
  jobId: text,
  assignmentId: text,
  worker: personRef,
  status: text,
  startedAt: time,
  endedAt: time,
  breakMinutes: whole,
  notes: maybe,
  deviceId: maybe,
  offlineQueued: z.boolean(),
  receivedAt: time,
  recordedBy: personRef,
  entryReason: maybe,
  decidedBy: personRef.nullable(),
  decidedAt: maybeTime,
});

/** The CEO's alone. */
export const heldRecordDetail = heldRecord.extend({
  decisionReason: maybe,
  jobStatus: text,
  completedAt: maybeTime,
  closedAt: maybeTime,
  cancelledAt: maybeTime,
  assignedAt: time,
  removedAt: maybeTime,
  startsBeforeAssignment: z.boolean(),
  endsAfterRemoval: z.boolean(),
  endsAfterCompletion: z.boolean(),
  rate: text,
  rateCurrency: text,
  rateSource: text,
  value: text,
  overlaps: z.array(
    z.strictObject({
      shiftId: text,
      jobId: text,
      startedAt: time,
      endedAt: maybeTime,
      recordedBy: personRef,
      status: text,
    }),
  ),
  overlapsTruncated: z.boolean(),
});

/** A hand entry answers the shift, or the held record on a finished job. */
export const shiftOrHeld = z.union([shift, heldRecord]);

export const workerShift = z.strictObject({
  shiftId: text,
  jobId: text,
  status: text,
  startedAt: time,
  endedAt: maybeTime,
  breakMinutes: whole,
  notes: maybe,
  pmClosed: z.boolean(),
  offlineQueued: z.boolean(),
  startReceivedAt: time,
  late: maybe,
  lateDecisionReason: maybe,
});

/**
 * A body that does not fit its schema is a fault of ours: a plain error, so a `500`. A `ZodError`
 * would be answered as the caller's mistake, naming the keys.
 */
function shaped(schema: z.ZodTypeAny, value: unknown): unknown {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error("A response does not fit its schema");
  return parsed.data;
}

export function sendOne(res: Response, schema: z.ZodTypeAny, value: unknown, status = 200): void {
  res.status(status).json({ data: shaped(schema, value) });
}

export function sendPage(
  res: Response,
  schema: z.ZodTypeAny,
  page: { readonly data: readonly unknown[]; readonly pagination: object },
): void {
  res.json({ data: page.data.map((item) => shaped(schema, item)), pagination: page.pagination });
}
