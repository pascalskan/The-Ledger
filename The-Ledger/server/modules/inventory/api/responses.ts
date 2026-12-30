import type { Response } from "express";
import { z } from "zod";

// The shapes of §6.3. Every body passes its schema on the way out, and each is strict: a key that is
// not listed fails the request instead of being sent. A worker's catalogue has a schema of its own.

const time = z.date().transform((at) => at.toISOString());
const text = z.string();
const maybe = text.nullable();

const personRef = z.strictObject({ userId: text, displayName: text, archived: z.boolean() });
const person = personRef.nullable();

export const item = z.strictObject({
  itemId: text,
  name: text,
  sku: maybe,
  category: text,
  description: maybe,
  unit: text,
  reorderThreshold: z.number().nullable(),
  status: text,
  totalQuantity: text,
  unitCost: text,
  currency: text,
  costSetBy: personRef,
  costSetAt: time,
  createdAt: time,
});

const costRow = { id: text, unitCost: text, currency: text, setBy: personRef, setAt: time };
export const cost = z.strictObject(costRow);
export const priceChange = z.strictObject({
  ...costRow,
  itemId: text,
  itemName: text,
  previous: cost.nullable(),
});

export const location = z.strictObject({
  locationId: text,
  type: text,
  name: text,
  siteId: maybe,
  holder: person,
  isDefault: z.boolean(),
  status: text,
  siteArchived: z.boolean(),
});

export const level = z.strictObject({
  itemId: text,
  itemName: text,
  unit: text,
  locationId: text,
  locationName: text,
  quantity: text,
  negative: z.boolean(),
  belowThreshold: z.boolean(),
  updatedAt: time,
});

export const movement = z.strictObject({
  movementId: text,
  kind: text,
  itemId: text,
  itemName: text,
  unit: text,
  locationId: text,
  locationName: text,
  quantity: text,
  transferId: maybe,
  note: maybe,
  recordedBy: person,
  recordedAt: time,
  unitCost: maybe,
  totalCost: maybe,
  jobId: maybe,
  jobTitle: maybe,
  worker: person,
  submissionId: maybe,
  writeOffRequestId: maybe,
  requestedBy: person,
});

export const transfer = z.strictObject({ movements: z.array(movement).length(2) });

export const catalogueItem = z.strictObject({
  itemId: text,
  name: text,
  sku: maybe,
  category: text,
  unit: text,
  active: z.boolean(),
});

const requestRow = {
  requestId: text,
  itemId: text,
  itemName: text,
  unit: text,
  locationId: text,
  locationName: text,
  quantity: text,
  reason: text,
  requestedBy: personRef,
  requestedAt: time,
  status: text,
  decidedBy: person,
  decidedAt: time.nullable(),
  decisionNote: maybe,
  movementId: maybe,
};
export const writeOffRequest = z.strictObject(requestRow);

/** The one request read alone: the decider is also given what is in force now. */
export const writeOffRequestDetail = z.strictObject({
  ...requestRow,
  current: z
    .strictObject({
      level: text,
      unitCost: text,
      value: text,
      currency: text,
      otherWaiting: z.array(
        z.strictObject({ requestId: text, quantity: text, requestedBy: personRef, requestedAt: time }),
      ),
      recentWriteOffs: z.array(
        z.strictObject({
          movementId: text,
          quantity: text,
          recordedAt: time,
          requestedBy: person,
          recordedBy: personRef,
        }),
      ),
    })
    .optional(),
});

const rateRow = {
  id: text,
  costModel: text,
  costRate: text,
  currency: text,
  setBy: personRef,
  setAt: time,
};
export const rate = z.strictObject(rateRow);
export const rateChange = z.strictObject({ ...rateRow, assetId: text, assetName: text, previous: rate.nullable() });
export const purchaseCost = z.strictObject({
  id: text,
  purchaseCost: text,
  currency: text,
  setBy: personRef,
  setAt: time,
});

const assignmentFields = {
  assignmentId: text,
  targetType: text,
  jobId: maybe,
  jobTitle: maybe,
  managerId: maybe,
  workerId: maybe,
  worker: person,
  siteId: maybe,
  assignedBy: personRef,
  assignedAt: time,
  jobOver: z.boolean(),
};
const assignment = z.strictObject(assignmentFields);
export const assignmentRow = z.strictObject({
  ...assignmentFields,
  endedAt: time.nullable(),
  endedBy: person,
  endReason: maybe,
});

export const maintenanceRow = z.strictObject({
  maintenanceId: text,
  startedAt: time,
  startedBy: personRef,
  notes: maybe,
  endedAssignment: assignment.nullable(),
  completedAt: time.nullable(),
  completedBy: person,
  completionNotes: maybe,
});

export const usageRow = z.strictObject({
  equipmentRecordId: text,
  recordedAt: time,
  durationMinutes: z.number(),
  jobId: maybe,
  jobTitle: maybe,
  worker: person,
  submissionId: maybe,
});

export const asset = z.strictObject({
  assetId: text,
  name: text,
  type: text,
  description: maybe,
  serialNumber: maybe,
  purchaseDate: maybe,
  locationId: maybe,
  locationName: maybe,
  locationInactive: z.boolean(),
  status: text,
  rate,
  purchaseCost: purchaseCost.nullable(),
  assignment: assignment.nullable(),
  openMaintenance: maintenanceRow.nullable(),
  shiftOpen: z.boolean(),
});

export const catalogueAsset = z.strictObject({
  assetId: text,
  name: text,
  type: text,
  serialNumber: maybe,
  mine: z.boolean(),
  active: z.boolean(),
});

const assetRequestRow = {
  requestId: text,
  kind: text,
  assetId: maybe,
  name: maybe,
  type: maybe,
  description: maybe,
  serialNumber: maybe,
  purchaseDate: maybe,
  locationId: maybe,
  locationName: maybe,
  costModel: maybe,
  costRate: maybe,
  purchaseCost: maybe,
  currency: text,
  againstRateId: maybe,
  againstPurchaseCostId: maybe,
  requestedBy: personRef,
  requestedAt: time,
  status: text,
  decidedBy: person,
  decidedAt: time.nullable(),
  decisionNote: maybe,
};
export const assetRequest = z.strictObject(assetRequestRow);

/** The one request read alone: the decider is also given what is in force now. */
export const assetRequestDetail = z.strictObject({
  ...assetRequestRow,
  current: z
    .strictObject({ assetStatus: text, rate, purchaseCost: purchaseCost.nullable() })
    .nullable()
    .optional(),
});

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
  res.json({ data: page.data.map((row) => shaped(schema, row)), pagination: page.pagination });
}
