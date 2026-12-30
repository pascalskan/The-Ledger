import { getJobContext, getWorkerClassification } from "../operational";
import { readApprovalForEffects, type ApprovalEffects } from "../review_centre";
import { createApprovalEffects } from "./application/approval-effects";
import { recordRepository } from "./infrastructure/record-repository";

/** The provider of `review_centre.approvalEffects`. */
export const createEffectsProvider = (): ApprovalEffects =>
  Object.freeze(
    createApprovalEffects({
      approval: readApprovalForEffects,
      records: recordRepository,
      classificationOf: getWorkerClassification,
      jobStatus: async (uow, jobId) => (await getJobContext(uow, jobId))?.status ?? null,
    }),
  );
