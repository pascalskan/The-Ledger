import { randomUUID } from "node:crypto";
import { AppError, type JsonValue, type UnitOfWork } from "../../../platform";
import type { PricedUsage, readUsageNames, UsageToPrice } from "../../inventory";
import { ApprovalRefused, type ApprovalEffects, type ApprovedReport } from "../../review_centre";
import { AUDIT_CATALOGUE } from "../domain/catalogue";
import type { RecordRef, UsageRecordRepository, UsageRecords } from "../domain/repositories";
import type { RecordType } from "../domain/values";
import { approvalOf, publish, type EffectDependencies } from "./approval-effects";

// What the approval of a report makes (§4.5, UC5-03): a stock record for each stock line and a usage
// record for each equipment line, priced by one call of Inventory at the moment of approval
// (invariant 7). A report never makes labour, expense or invoice records.

export interface ReportDependencies extends EffectDependencies {
  readonly usage: UsageRecordRepository<UnitOfWork>;
  readonly price: (uow: UnitOfWork, query: UsageToPrice) => Promise<PricedUsage>;
  /** What a repeat names the places by: it prices nothing, so a place closed since refuses nothing. */
  readonly names: typeof readUsageNames;
}

/** The one business refusal of the port: the reviewer chose the place, and can choose another. */
async function priced(deps: ReportDependencies, uow: UnitOfWork, query: UsageToPrice): Promise<PricedUsage> {
  try {
    return await deps.price(uow, query);
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== "LOCATION_NOT_AVAILABLE") throw error;
    const details = error.details as { readonly lineNos?: readonly number[] } | undefined;
    throw new ApprovalRefused("LOCATION_NOT_AVAILABLE", details?.lineNos);
  }
}

/** The records and what was applied, both from the rows as written; a place's name is on no record. */
function answer(made: UsageRecords, placeName: (locationId: string) => string) {
  const ref = (recordType: RecordType) => (row: { readonly recordId: string }) => ({
    recordType,
    recordId: row.recordId,
  });
  const records: RecordRef[] = [
    ...made.equipment.map(ref("equipment_usage_record")),
    ...made.stock.map(ref("inventory_mutation")),
  ];
  return {
    records,
    applied: {
      stockLines: made.stock.map(({ lineNo, locationId, unitCost, currency }) => ({
        lineNo,
        locationId,
        locationName: placeName(locationId),
        unitCost,
        currency,
      })),
      equipmentLines: made.equipment.map(({ lineNo, costModel, costRate, currency }) => ({
        lineNo,
        costModel,
        costRate,
        currency,
      })),
    },
  };
}

/** One audit entry and one event for each record, from the report to it. */
async function trace(uow: UnitOfWork, report: ApprovedReport, made: UsageRecords) {
  const { submissionId, jobId, workerId } = report;
  const entry = (
    type: keyof typeof AUDIT_CATALOGUE,
    recordType: RecordType,
    recordId: string,
    newValue: Record<string, JsonValue>,
  ) =>
    uow.audit.append({
      entryType: AUDIT_CATALOGUE[type].type,
      sourceObjectType: "Report",
      sourceObjectId: submissionId,
      destinationObjectType: recordType,
      destinationObjectId: recordId,
      newValue,
      jobId,
      externalReference: jobId,
    });

  for (const { recordId, stockItemId, locationId, quantity, unitCost, amount } of made.stock) {
    await entry("inventoryMutationCreated", "inventory_mutation", recordId, {
      stockItemId,
      locationId,
      quantity,
      unitCost,
      amount,
    });
    await publish(uow, "inventoryMutationCreated", { type: "inventory_mutation", id: recordId }, jobId, {
      mutationId: recordId,
      jobId,
      workerId,
      submissionId,
      stockItemId,
      locationId,
      quantity,
    });
  }
  for (const { recordId, assetId, durationMinutes, costModel, costRate, amount } of made.equipment) {
    await entry("equipmentUsageRecorded", "equipment_usage_record", recordId, {
      assetId,
      durationMinutes,
      costModel,
      costRate,
      amount,
    });
    await publish(uow, "equipmentUsageRecorded", { type: "equipment_usage_record", id: recordId }, jobId, {
      equipmentRecordId: recordId,
      jobId,
      workerId,
      submissionId,
      assetId,
      durationMinutes,
    });
  }
}

export function createReportEffect(deps: ReportDependencies): ApprovalEffects["reportApproved"] {
  return async (uow, report) => {
    // A report is never direct, and none is late: hours and costs alone reach a finished job.
    await approvalOf(deps, uow, report, "report", { isDirect: false, arrivedLate: null });
    const { submissionId, jobId, workerId } = report;
    // What is priced is what the port was told; what is recorded is the frozen line. A line told as
    // another thing would take one's quantity at the other's cost.
    const told = [
      ...report.stockLines.map((line) => `stock ${line.lineNo} ${line.stockItemId}`),
      ...report.equipmentLines.map((line) => `equipment ${line.lineNo} ${line.assetId}`),
    ];
    const frozen = await deps.usage.listLines(uow, submissionId);
    if (told.sort().join() !== [...frozen].sort().join()) {
      throw new Error("What the approval port was told of the lines is not what was approved");
    }

    if ((await deps.records.listOfSubmission(uow, submissionId)).length > 0) {
      const made = await deps.usage.listUsage(uow, submissionId);
      const { locations } = await deps.names(uow, {
        stockItemIds: [],
        assetIds: [],
        locationIds: made.stock.map((row) => row.locationId),
      });
      return answer(made, (locationId) => locations.get(locationId)!);
    }
    if (report.stockLines.length === 0 && report.equipmentLines.length === 0) {
      return answer({ stock: [], equipment: [] }, () => "");
    }

    const prices = await priced(deps, uow, {
      jobId,
      workerId,
      stock: report.stockLines.map(({ lineNo, stockItemId, locationId }) => ({ lineNo, stockItemId, locationId })),
      assets: report.equipmentLines.map(({ lineNo, assetId }) => ({ lineNo, assetId })),
    });
    const made = await deps.usage.insertUsage(
      uow,
      { submissionId, workerId },
      prices.stock.map(({ lineNo, locationId, unitCost, currency }) => ({
        recordId: randomUUID(),
        lineNo,
        locationId,
        unitCost,
        currency,
      })),
      prices.assets.map(({ lineNo, costModel, costRate, currency }) => ({
        recordId: randomUUID(),
        lineNo,
        costModel,
        costRate,
        currency,
      })),
    );
    await trace(uow, report, made);
    const named = new Map(prices.stock.map((line) => [line.locationId, line.locationName]));
    return answer(made, (locationId) => named.get(locationId)!);
  };
}
