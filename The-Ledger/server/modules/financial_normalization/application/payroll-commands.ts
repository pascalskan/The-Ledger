import { z } from "zod";
import { MAX_LIMIT, NotFoundError, type ExecutionContext, type UnitOfWork, type UserAuthorityPort } from "../../../platform";
import { ceoReentryBounds, type ApiRequest, type CeoReentry } from "../../identity";
import { rolesFor } from "../domain/access-policy";
import { AUDIT_CATALOGUE } from "../domain/catalogue";
import { parseDecimal, sameDecimal } from "../domain/decimal";
import { RefusalError } from "../domain/errors";
import { payrollCsv } from "../domain/payroll-file";
import type { NewExport, PayrollStore } from "../domain/payroll-store";
import { CLASSIFICATIONS, parsePeriod } from "../domain/values";
import { actorFor, parsed, uuid, type ReadDependencies } from "./context";
import { allJobTitles, viewExport, type ExportView } from "./payroll-views";

// UC5-07 and 08 (§5.3). The export is the one use case of the module that takes two units: the CEO's
// password and code are compared with no unit open (§4.15), then the second unit takes the entries,
// asks every condition again after its locks, and writes only what the CEO was shown (§4.9, §4.13).

export interface PayrollCommandDependencies extends ReadDependencies {
  readonly authority: UserAuthorityPort;
  readonly payroll: PayrollStore<UnitOfWork>;
  readonly reentry: CeoReentry;
  /** Dates "today" and the file's `Generated At`. */
  readonly now: () => Date;
}

/** The two secrets are optional here, so that a missing one is Identity's refusal and not a `400`. */
const exportBody = z.strictObject({
  exportId: uuid,
  periodStart: z.unknown(),
  periodEnd: z.unknown(),
  entryCount: z.number().int().min(0).max(2_147_483_647),
  grossValue: z.unknown(),
  selectionDigest: z.string().regex(/^[0-9a-f]{64}$/),
  currentPassword: ceoReentryBounds.currentPassword,
  code: ceoReentryBounds.code,
});

const fileQuery = z.strictObject({ classification: z.enum(CLASSIFICATIONS) });

export interface ExportAnswer {
  readonly view: ExportView;
  /** False for a repeat. */
  readonly created: boolean;
}

export interface PayrollFile {
  readonly name: string;
  readonly content: string;
}

export function createPayrollCommands(deps: PayrollCommandDependencies) {
  return Object.freeze({
    /** UC5-07. */
    async exportPayroll(context: ExecutionContext, req: ApiRequest, input: unknown): Promise<ExportAnswer> {
      const actor = actorFor(context, "exportPayroll");
      // Copied before the comparison, which drops the request's body.
      const { currentPassword, code, ...fields } = parsed(exportBody, input, "body");
      const period = parsePeriod(fields.periodStart, fields.periodEnd, deps.now());
      const sent: NewExport = {
        exportId: fields.exportId,
        periodStart: period.start,
        periodEnd: period.end,
        createdBy: actor.userId,
      };
      const shown = {
        entryCount: fields.entryCount,
        grossValue: parseDecimal("grossValue", fields.grossValue, { digits: 28, places: 2 }),
        selectionDigest: fields.selectionDigest,
      };

      /**
       * The answer to an export already made, or null. What it took is compared, not the digest, which
       * is not stored; another's export, or one of other dates or figures, holds the id (§4.14).
       */
      const repeat = async (uow: UnitOfWork): Promise<ExportAnswer | null> => {
        const found = await deps.payroll.findExport(uow, sent.exportId);
        if (found === null) return null;
        const same =
          found.createdBy === sent.createdBy &&
          found.periodStart === sent.periodStart &&
          found.periodEnd === sent.periodEnd &&
          found.entryCount === shown.entryCount &&
          sameDecimal(found.grossValue, shown.grossValue);
        if (!same) throw new RefusalError("ID_IN_USE", "That id is already in use.");
        return { view: await viewExport(deps, uow, found), created: false };
      };

      const first = await deps.run(context, async (uow) => {
        await deps.authority.lockAndConfirm(uow, rolesFor("exportPayroll"));
        const answered = await repeat(uow);
        return answered !== null ? { answered } : { prepared: await deps.reentry.prepare(uow) };
      });
      if (first.answered !== undefined) return first.answered;
      const proof = await first.prepared.compare(req, { currentPassword, code });

      return deps.run(context, async (uow) => {
        await deps.authority.lockAndConfirm(uow, rolesFor("exportPayroll"));
        const locked = await deps.payroll.lockUnexported(uow, sent.periodEnd);
        await deps.reentry.confirm(uow, proof);
        const answered = await repeat(uow);
        if (answered !== null) return answered;
        const now = await deps.payroll.selectLocked(uow, sent.periodEnd, locked);
        if (now.recordIds.length === 0) {
          throw new RefusalError("NOTHING_TO_EXPORT", "There is nothing to export up to that date.");
        }
        if (
          now.entryCount !== shown.entryCount ||
          !sameDecimal(now.grossValue, shown.grossValue) ||
          now.selectionDigest !== shown.selectionDigest
        ) {
          throw new RefusalError("RECORD_CHANGED", "What would be exported has changed. Look at the list again.");
        }
        if (!(await deps.payroll.insertExport(uow, sent))) {
          // Taken by a unit this one did not wait for: seen by a new statement.
          const taken = await repeat(uow);
          if (taken !== null) return taken;
          throw new RefusalError("ID_IN_USE", "That id is already in use.");
        }
        const { payrollRecords } = await deps.payroll.insertPayroll(uow, sent.exportId, now.recordIds);
        await uow.audit.append({
          entryType: AUDIT_CATALOGUE.payrollExported.type,
          sourceObjectType: "payroll_export",
          sourceObjectId: sent.exportId,
          newValue: {
            periodStart: sent.periodStart,
            periodEnd: sent.periodEnd,
            entryCount: now.entryCount,
            payrollRecordCount: payrollRecords,
            grossValue: now.grossValue,
          },
        });
        const made = await deps.payroll.findExport(uow, sent.exportId);
        if (made === null) throw new Error("The export just written cannot be read");
        return { view: await viewExport(deps, uow, made), created: true };
      });
    },

    /** UC5-08. The content is handed out only when the unit, and so the audit entry, has committed. */
    async downloadFile(context: ExecutionContext, rawExportId: unknown, input: unknown): Promise<PayrollFile> {
      actorFor(context, "downloadPayrollFile");
      const exportId = parsed(uuid, rawExportId, "exportId");
      const { classification } = parsed(fileQuery, input, "query");

      return deps.run(context, async (uow) => {
        await deps.authority.lockAndConfirm(uow, rolesFor("downloadPayrollFile"));
        const found = await deps.payroll.findPeriod(uow, exportId);
        if (found === null) throw new NotFoundError();
        const rows = await deps.payroll.listFileRecords(uow, exportId, classification);
        const workers = [...new Set(rows.map((row) => row.workerId))];
        const names = new Map<string, string>();
        for (let start = 0; start < workers.length; start += MAX_LIMIT) {
          const block = workers.slice(start, start + MAX_LIMIT);
          for (const person of await deps.users.getDisplayNames(uow, block)) {
            names.set(person.userId, person.displayName);
          }
        }
        const titles = await allJobTitles(deps, uow, rows.flatMap((row) => row.jobIds));
        const content = payrollCsv(
          {
            exportId,
            periodStart: found.periodStart,
            periodEnd: found.periodEnd,
            classification,
            generatedAt: deps.now(),
          },
          rows.map((row) => {
            const workerName = names.get(row.workerId);
            if (workerName === undefined) throw new Error("A row names a user Identity does not know");
            return { ...row, workerName, jobTitles: row.jobIds.map(titles) };
          }),
        );
        await uow.audit.append({
          entryType: AUDIT_CATALOGUE.payrollExportDownloaded.type,
          sourceObjectType: "payroll_export",
          sourceObjectId: exportId,
          newValue: { exportId, classification, rowCount: rows.length },
        });
        return { name: `payroll-${found.periodEnd}-${classification}.csv`, content };
      });
    },
  });
}

export type PayrollCommands = ReturnType<typeof createPayrollCommands>;
