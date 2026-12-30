import { z } from "zod";
import {
  buildPage,
  decodeCursor,
  NotFoundError,
  parsePageQuery,
  type ExecutionContext,
  type Page,
  type UnitOfWork,
} from "../../../platform";
import { subtractMoney } from "../domain/decimal";
import type { PayrollStore, UnexportedPage, StoredPayrollRecord } from "../domain/payroll-store";
import { CLASSIFICATIONS, parseDate } from "../domain/values";
import { actorFor, isTime, jobTitles, parsed, uuid, type ReadDependencies } from "./context";
import { exportView, viewExport, type ExportView } from "./payroll-views";
import { readPeople, type PersonRef } from "./people";

// Q5-06 to 08 (§5.6, §6.2): what an export would take, past exports, and what was corrected after one.
// The CEO's alone, and refused before any row is read.

export interface PayrollReadDependencies extends ReadDependencies {
  readonly payroll: PayrollStore<UnitOfWork>;
}

export type UnexportedEntryView = Omit<UnexportedPage["entries"][number], "workerId"> & {
  readonly worker: PersonRef;
  readonly jobTitle: string;
};

export type UnexportedView = Omit<UnexportedPage, "entries"> & Page<UnexportedEntryView>;

export type PayrollRecordView = Omit<StoredPayrollRecord, "workerId"> & { readonly worker: PersonRef };

export type ExportDetailView = ExportView & Page<PayrollRecordView>;

export interface CorrectedAfterExportView {
  readonly recordId: string;
  readonly worker: PersonRef;
  readonly jobId: string;
  readonly jobTitle: string;
  readonly workDate: string;
  readonly exportId: string;
  readonly exportedGross: string;
  readonly currentGross: string;
  readonly difference: string;
  readonly lastCorrectedAt: Date;
}

// `limit` and `cursor` are the platform's to read; these are every key a list takes.
const paging = { limit: z.unknown().optional(), cursor: z.unknown().optional() };
const unexportedQuery = z.strictObject({ ...paging, periodEnd: z.unknown() });
const pageQuery = z.strictObject(paging);
const correctedQuery = z.strictObject({ ...paging, exportId: uuid.optional(), workerId: uuid.optional() });

const date = z.string().regex(/^\d{4}-\d\d-\d\d$/).refine((text) => isTime(`${text}T00:00:00.000000Z`));
const unexportedPosition = z.strictObject({ workDate: date, recordId: uuid });
const exportPosition = z.strictObject({
  createdAt: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/).refine(isTime),
  exportId: uuid,
});
const recordPosition = z.strictObject({ workerId: uuid, classification: z.enum(CLASSIFICATIONS) });
const correctedPosition = z.strictObject({ workerId: uuid, workDate: date, recordId: uuid });

function pageOf<Position>(input: unknown, position: z.ZodType<Position, z.ZodTypeDef, unknown>) {
  const { limit, cursor } = parsePageQuery(input as Record<string, unknown>);
  return { limit, after: cursor === undefined ? null : decodeCursor(cursor, position) };
}

export function createPayrollReads(deps: PayrollReadDependencies) {
  return Object.freeze({
    /** Q5-06: the entries not yet exported up to a date, with the whole selection's figures. */
    async unexported(context: ExecutionContext, input: unknown): Promise<UnexportedView> {
      actorFor(context, "listUnexportedEntries");
      const periodEnd = parseDate("periodEnd", parsed(unexportedQuery, input, "query").periodEnd);
      const { limit, after } = pageOf(input, unexportedPosition);
      return deps.run(context, async (uow) => {
        const found = await deps.payroll.listUnexported(uow, periodEnd, { after, limit: limit + 1 });
        const { entries, ...figures } = found;
        const page = buildPage(entries, limit, ({ workDate, recordId }) => ({ workDate, recordId }));
        const people = await readPeople(deps.users, uow, page.data.map((entry) => entry.workerId));
        const titles = await jobTitles(deps, uow, page.data.map((entry) => entry.jobId));
        const data = page.data.map(({ workerId, ...entry }) => ({
          ...entry,
          worker: people(workerId),
          jobTitle: titles(entry.jobId),
        }));
        return { ...figures, data, pagination: page.pagination };
      });
    },

    /** Q5-07: past exports, newest first. */
    async exports(context: ExecutionContext, input: unknown): Promise<Page<ExportView>> {
      actorFor(context, "readPastExports");
      parsed(pageQuery, input, "query");
      const { limit, after } = pageOf(input, exportPosition);
      return deps.run(context, async (uow) => {
        const rows = await deps.payroll.listExports(uow, { after, limit: limit + 1 });
        const page = buildPage(rows, limit, (row) => ({ createdAt: row.position, exportId: row.exportId }));
        const people = await readPeople(deps.users, uow, page.data.map((row) => row.createdBy));
        return { ...page, data: page.data.map((row) => exportView(row, people)) };
      });
    },

    /** Q5-07: one export with its payroll records. */
    async export(context: ExecutionContext, rawExportId: unknown, input: unknown): Promise<ExportDetailView> {
      actorFor(context, "readPastExports");
      const exportId = parsed(uuid, rawExportId, "exportId");
      parsed(pageQuery, input, "query");
      const { limit, after } = pageOf(input, recordPosition);
      return deps.run(context, async (uow) => {
        const found = await deps.payroll.findExport(uow, exportId);
        if (found === null) throw new NotFoundError();
        const rows = await deps.payroll.listPayrollRecords(uow, exportId, { after, limit: limit + 1 });
        const page = buildPage(rows, limit, ({ workerId, classification }) => ({ workerId, classification }));
        const view = await viewExport(deps, uow, found);
        const people = await readPeople(deps.users, uow, page.data.map((row) => row.workerId));
        const data = page.data.map(({ workerId, ...row }) => ({ ...row, worker: people(workerId) }));
        return { ...view, data, pagination: page.pagination };
      });
    },

    /** Q5-08: entries corrected after their export, by worker. */
    async correctedAfterExport(context: ExecutionContext, input: unknown): Promise<Page<CorrectedAfterExportView>> {
      actorFor(context, "readCorrectionsAfterExport");
      const { exportId, workerId } = parsed(correctedQuery, input, "query");
      const { limit, after } = pageOf(input, correctedPosition);
      return deps.run(context, async (uow) => {
        const rows = await deps.payroll.listCorrectedAfterExport(uow, {
          exportId: exportId ?? null,
          workerId: workerId ?? null,
          after,
          limit: limit + 1,
        });
        const page = buildPage(rows, limit, (row) => ({
          workerId: row.workerId,
          workDate: row.workDate,
          recordId: row.recordId,
        }));
        const people = await readPeople(deps.users, uow, page.data.map((row) => row.workerId));
        const titles = await jobTitles(deps, uow, page.data.map((row) => row.jobId));
        const data = page.data.map(({ workerId: worker, ...row }) => ({
          ...row,
          worker: people(worker),
          jobTitle: titles(row.jobId),
          difference: subtractMoney(row.currentGross, row.exportedGross),
        }));
        return { ...page, data };
      });
    },
  });
}

export type PayrollReads = ReturnType<typeof createPayrollReads>;
