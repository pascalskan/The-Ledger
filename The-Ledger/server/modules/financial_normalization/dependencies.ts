import type { UnitOfWork } from "../../platform";
import { priceUsage, readUsageNames } from "../inventory";
import { getJobContext, getWorkerClassification } from "../operational";
import { readApprovalForEffects, type ApprovalEffects } from "../review_centre";
import { createApprovalEffects } from "./application/approval-effects";
import { createReportEffect } from "./application/report-effects";
import { recordRepository } from "./infrastructure/record-repository";
import { usageRecordRepository } from "./infrastructure/usage-repository";

/** The provider of `review_centre.approvalEffects`. */
export function createEffectsProvider(): ApprovalEffects {
  const deps = {
    approval: readApprovalForEffects,
    records: recordRepository,
    classificationOf: getWorkerClassification,
    jobStatus: async (uow: UnitOfWork, jobId: string) => (await getJobContext(uow, jobId))?.status ?? null,
  };
  return Object.freeze({
    ...createApprovalEffects(deps),
    reportApproved: createReportEffect({ ...deps, usage: usageRecordRepository, price: priceUsage, names: readUsageNames }),
  });
}
