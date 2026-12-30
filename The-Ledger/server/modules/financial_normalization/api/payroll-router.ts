import type { Router } from "express";
import type { ModuleDeps } from "../../../platform";
import type { PayrollCommands } from "../application/payroll-commands";
import type { PayrollReads } from "../application/payroll-reads";
import {
  correctedAfterExportSchema,
  exportSchema,
  payrollRecordSchema,
  unexportedEntrySchema,
  unexportedFiguresSchema,
} from "./payroll-responses";
import { sendOne, sendPage, shaped } from "./record-responses";
import { allowing, handle, noQuery } from "./route-guards";

// The payroll routes of `/api/v1/financial` (§6.1, §6.3): the CEO's alone. The wrong role is refused
// before its path, query or body is looked at.

export function addPayrollRoutes(
  deps: ModuleDeps,
  router: Router,
  reads: PayrollReads,
  commands: PayrollCommands,
): void {
  const allow = allowing(deps);

  router.get(
    "/payroll/unexported",
    allow("listUnexportedEntries"),
    handle(async (req, res) => {
      const { data, pagination, ...figures } = await reads.unexported(deps.contextOf(req), req.query);
      res.json({
        ...(shaped(unexportedFiguresSchema, figures) as object),
        data: data.map((entry) => shaped(unexportedEntrySchema, entry)),
        pagination,
      });
    }),
  );
  router.post(
    "/payroll/exports",
    allow("exportPayroll"),
    noQuery,
    handle(async (req, res) => {
      const { view, created } = await commands.exportPayroll(deps.contextOf(req), req, req.body);
      sendOne(res, exportSchema, view, created ? 201 : 200);
    }),
  );
  router.get(
    "/payroll/exports",
    allow("readPastExports"),
    handle(async (req, res) => sendPage(res, exportSchema, await reads.exports(deps.contextOf(req), req.query))),
  );
  router.get(
    "/payroll/exports/:exportId",
    allow("readPastExports"),
    handle(async (req, res) => {
      const { data, pagination, ...view } = await reads.export(deps.contextOf(req), req.params.exportId, req.query);
      res.json({
        ...(shaped(exportSchema, view) as object),
        data: data.map((row) => shaped(payrollRecordSchema, row)),
        pagination,
      });
    }),
  );
  router.get(
    "/payroll/exports/:exportId/file",
    allow("downloadPayrollFile"),
    handle(async (req, res) => {
      // The audit entry has committed when the content is here; a failure before that sends no file.
      const file = await commands.downloadFile(deps.contextOf(req), req.params.exportId, req.query);
      res
        .status(200)
        .setHeader("Content-Type", "text/csv; charset=utf-8")
        .setHeader("Content-Disposition", `attachment; filename="${file.name}"`)
        .end(file.content, "utf8");
    }),
  );
  router.get(
    "/payroll/corrections",
    allow("readCorrectionsAfterExport"),
    handle(async (req, res) =>
      sendPage(res, correctedAfterExportSchema, await reads.correctedAfterExport(deps.contextOf(req), req.query)),
    ),
  );
}
