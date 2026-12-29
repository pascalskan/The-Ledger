import { z } from "zod";
import { ValidationError } from "../../../platform";
import {
  parseExpenseCategory,
  parseIssueType,
  parseObservationType,
  parseSeverity,
} from "../domain/codes";
import { expenseAmount, stockQuantity } from "../domain/money";
import type { FilePurpose, NewFile } from "../domain/repositories";
import { WorkedTime } from "../domain/worked-time";
import { cleanLine, cleanLines } from "../domain/text-rule";
import { fieldsOf } from "./fields";

// The bodies of UC4-02 to 05 (§6.1) and the values as they will be stored, so that a repeat compares
// equal to its row. Shape, counts and types are `400`, before any row is read (§3.5, §4.13).

const MAX_BYTES = 10_485_760;
const MAX_LINES = 50;

const uuid = z
  .string()
  .uuid()
  .transform((id) => id.toLowerCase());
const optionalUuid = uuid.nullish().transform((id) => id ?? null);
const calendarDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((day) => {
    const at = new Date(`${day}T00:00:00Z`);
    // The database has no year 0.
    return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(day) && !day.startsWith("0000");
  });

// A new file, or one carried from the row being corrected.
const fileDeclaration = z.union([
  z.strictObject({ fileId: uuid, contentType: z.string(), byteSize: z.number().int() }),
  z.strictObject({ fileId: uuid, copiedFromFileId: uuid }),
]);
type FileDeclaration = z.output<typeof fileDeclaration>;

const sentFrom = {
  // Within the years a column holds and gives back as written, after the offset.
  capturedAt: z
    .string()
    .datetime({ offset: true })
    .refine((at) => {
      const year = new Date(at).getUTCFullYear();
      return year >= 100 && year <= 9999;
    })
    .nullish(),
  offlineQueued: z.boolean(),
  deviceId: z.unknown().optional(),
};

/** Absent, null or blank: none. */
export const optionalText = (raw: unknown, clean: (value: unknown) => string): string | null =>
  raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "") ? null : clean(raw);

const notes = (raw: unknown) => optionalText(raw, (value) => cleanLines("notes", value, 1, 200));

const envelope = (body: { capturedAt?: string | null; offlineQueued: boolean; deviceId?: unknown }) => ({
  capturedAt: body.capturedAt ? new Date(body.capturedAt) : null,
  offlineQueued: body.offlineQueued,
  deviceId: optionalText(body.deviceId, (value) => cleanLine("deviceId", value, 1, 100)),
});

const refuse = (field: string, message: string) => new ValidationError(undefined, { [field]: [message] });

interface Group {
  readonly purpose: FilePurpose;
  readonly observationNo: number | null;
  readonly files: readonly FileDeclaration[];
}

/**
 * The declared files as rows, numbered from 1 within each purpose. A carried one has no type or size
 * of its own: they are copied from the file it names (§5.1).
 */
function declaredFiles(groups: readonly Group[]): NewFile[] {
  const rows: NewFile[] = [];
  const seen = new Set<string>();
  const positions = new Map<FilePurpose, number>();
  for (const { purpose, observationNo, files } of groups) {
    for (const file of files) {
      if (seen.has(file.fileId)) throw refuse("files", "Each file has an id of its own.");
      seen.add(file.fileId);
      const position = (positions.get(purpose) ?? 0) + 1;
      positions.set(purpose, position);
      const carried = "copiedFromFileId" in file ? file.copiedFromFileId : null;
      if (!("copiedFromFileId" in file)) {
        const types = purpose === "receipt" ? ["image/jpeg", "image/png", "application/pdf"] : ["image/jpeg", "image/png"];
        if (!types.includes(file.contentType)) throw refuse("files", "This type of file is not accepted here.");
        if (file.byteSize < 1 || file.byteSize > MAX_BYTES) throw refuse("files", "A file is at most 10 MB.");
      }
      rows.push({
        fileId: file.fileId,
        purpose,
        observationNo,
        position,
        contentType: "contentType" in file ? file.contentType : "",
        byteSize: "byteSize" in file ? file.byteSize : 0,
        copiedFromFileId: carried,
        storageKey: null,
        uploadedAt: null,
      });
    }
  }
  return rows;
}

const timesheetBody = z.strictObject({
  submissionId: uuid,
  shiftId: uuid,
  rejectedSubmissionRef: optionalUuid,
  workedSeconds: z.unknown(),
  breakMinutes: z.number().int().min(0).max(2_147_483_647),
  notes: z.unknown().optional(),
  ...sentFrom,
});

export function parseTimesheet(raw: unknown) {
  const body = fieldsOf(timesheetBody, raw);
  return {
    submissionId: body.submissionId,
    shiftId: body.shiftId,
    rejectedSubmissionRef: body.rejectedSubmissionRef,
    workedSeconds: new WorkedTime(body.workedSeconds).seconds,
    breakMinutes: body.breakMinutes,
    notes: optionalText(body.notes, (value) => cleanLines("notes", value, 1, 2000)),
    ...envelope(body),
  };
}

const reportBody = z.strictObject({
  submissionId: uuid,
  shiftId: uuid,
  rejectedSubmissionRef: optionalUuid,
  workSummary: z.unknown(),
  stockLines: z
    .array(z.strictObject({ stockItemId: uuid, quantity: z.unknown(), notes: z.unknown().optional() }))
    .max(MAX_LINES),
  equipmentLines: z
    .array(
      z.strictObject({
        assetId: uuid,
        durationMinutes: z.number().int().min(1).max(2_147_483_647),
        notes: z.unknown().optional(),
      }),
    )
    .max(MAX_LINES),
  observations: z
    .array(z.strictObject({ type: z.unknown(), description: z.unknown(), photos: z.array(fileDeclaration).max(3) }))
    .max(MAX_LINES),
  photos: z.array(fileDeclaration).max(10),
  ...sentFrom,
});

export function parseReport(raw: unknown) {
  const body = fieldsOf(reportBody, raw);
  return {
    submissionId: body.submissionId,
    shiftId: body.shiftId,
    rejectedSubmissionRef: body.rejectedSubmissionRef,
    workSummary: cleanLines("workSummary", body.workSummary, 1, 2000),
    stockLines: body.stockLines.map((l) => ({
      stockItemId: l.stockItemId,
      quantity: stockQuantity(l.quantity),
      notes: notes(l.notes),
    })),
    equipmentLines: body.equipmentLines.map((l) => ({
      assetId: l.assetId,
      durationMinutes: l.durationMinutes,
      notes: notes(l.notes),
    })),
    observations: body.observations.map((o) => ({
      observationType: parseObservationType(o.type),
      description: cleanLines("description", o.description, 1, 500),
    })),
    files: declaredFiles([
      { purpose: "report_photo", observationNo: null, files: body.photos },
      ...body.observations.map((o, i): Group => ({ purpose: "qa_photo", observationNo: i + 1, files: o.photos })),
    ]),
    ...envelope(body),
  };
}

const expenseBody = z.strictObject({
  submissionId: uuid,
  jobId: uuid,
  amount: z.unknown(),
  currency: z.unknown().optional(),
  category: z.unknown(),
  dateIncurred: calendarDate,
  description: z.unknown(),
  billableToClient: z.boolean(),
  sourceIssueId: optionalUuid,
  rejectedSubmissionRef: optionalUuid,
  receipt: fileDeclaration.nullish(),
  ...sentFrom,
});

export function parseExpense(raw: unknown) {
  const body = fieldsOf(expenseBody, raw);
  const money = expenseAmount(body.amount, body.currency ?? "GBP");
  return {
    submissionId: body.submissionId,
    jobId: body.jobId,
    amount: money,
    category: parseExpenseCategory(body.category),
    dateIncurred: body.dateIncurred,
    description: cleanLines("description", body.description, 1, 500),
    billableToClient: body.billableToClient,
    sourceIssueId: body.sourceIssueId,
    rejectedSubmissionRef: body.rejectedSubmissionRef,
    files: declaredFiles([{ purpose: "receipt", observationNo: null, files: body.receipt ? [body.receipt] : [] }]),
    ...envelope(body),
  };
}

const issueBody = z.strictObject({
  issueId: uuid,
  jobId: uuid,
  issueType: z.unknown(),
  severity: z.unknown(),
  title: z.unknown(),
  description: z.unknown(),
  costRequest: z.boolean(),
  photos: z.array(fileDeclaration).max(5),
  ...sentFrom,
});

export function parseIssue(raw: unknown) {
  const body = fieldsOf(issueBody, raw);
  return {
    issueId: body.issueId,
    jobId: body.jobId,
    issueType: parseIssueType(body.issueType),
    severity: parseSeverity(body.severity),
    title: cleanLine("title", body.title, 1, 100),
    description: cleanLines("description", body.description, 1, 2000),
    costRequest: body.costRequest,
    files: declaredFiles([{ purpose: "issue_photo", observationNo: null, files: body.photos }]),
    ...envelope(body),
  };
}
