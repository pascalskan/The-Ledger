import { and, eq, sql } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { PricingRepository } from "../domain/repositories";
import { timesheetPricing } from "./schema";

// The one read of a timesheet's price (§4.4), and its one change: the lowering at approval. Three use
// cases are given it: the reviewer's view and the approval, and a correction, which is given the read
// alone, copies the price and answers none of it.

const ofTimesheet = (uow: UnitOfWork, submissionId: string) =>
  and(eq(timesheetPricing.companyId, uow.context.companyId), eq(timesheetPricing.submissionId, submissionId));

export const pricingRepository: PricingRepository<UnitOfWork> = {
  async findPrice(uow, submissionId) {
    const [row] = await uow.tx
      .select({
        rate: timesheetPricing.rate,
        rateCurrency: timesheetPricing.rateCurrency,
        rateSource: timesheetPricing.rateSource,
        rateSetBy: timesheetPricing.rateSetBy,
        billableSeconds: timesheetPricing.billableSeconds,
        grossValue: timesheetPricing.grossValue,
        billableAdjustmentReason: timesheetPricing.billableAdjustmentReason,
      })
      .from(timesheetPricing)
      .where(ofTimesheet(uow, submissionId));
    return row ?? null;
  },

  async adjustBillable(uow, submissionId, billableSeconds, reason) {
    await uow.tx
      .update(timesheetPricing)
      .set({
        billableSeconds,
        grossValue: sql`round(${timesheetPricing.rate} * ${billableSeconds}::int / 3600, 2)`,
        billableAdjustmentReason: reason,
      })
      .where(ofTimesheet(uow, submissionId));
  },
};
