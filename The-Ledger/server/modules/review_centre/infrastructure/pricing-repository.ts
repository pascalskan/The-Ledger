import { and, eq } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { PricingRepository } from "../domain/repositories";
import { timesheetPricing } from "./schema";

// The one read of a timesheet's price (§4.4). Only the reviewer's view, the approval and a correction,
// which copies it and answers none of it, are given it.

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
      .where(
        and(
          eq(timesheetPricing.companyId, uow.context.companyId),
          eq(timesheetPricing.submissionId, submissionId),
        ),
      );
    return row ?? null;
  },
};
