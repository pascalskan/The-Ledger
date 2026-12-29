import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { ItemChange } from "../domain/item-correction";
import type { ItemCorrectionRepository, StoredItemCorrection } from "../domain/repositories";
import { itemCorrections } from "./schema";

// T4-13: inserted once and only read after.

const stored = ({ companyId: _company, changes, ...rest }: typeof itemCorrections.$inferSelect): StoredItemCorrection => ({
  ...rest,
  changes: changes as ItemChange[],
});

export const itemCorrectionRepository: ItemCorrectionRepository<UnitOfWork> = {
  async find(uow, correctionId) {
    const [row] = await uow.tx
      .select()
      .from(itemCorrections)
      .where(and(eq(itemCorrections.companyId, uow.context.companyId), eq(itemCorrections.correctionId, correctionId)));
    return row === undefined ? null : stored(row);
  },

  async listOf(uow, submissionId) {
    const rows = await uow.tx
      .select()
      .from(itemCorrections)
      .where(and(eq(itemCorrections.companyId, uow.context.companyId), eq(itemCorrections.submissionId, submissionId)))
      .orderBy(asc(itemCorrections.correctionNo));
    return rows.map(stored);
  },

  async countOf(uow, submissionIds) {
    if (submissionIds.length === 0) return new Map();
    const rows = await uow.tx
      .select({ submissionId: itemCorrections.submissionId, corrections: count() })
      .from(itemCorrections)
      .where(
        and(
          eq(itemCorrections.companyId, uow.context.companyId),
          inArray(itemCorrections.submissionId, [...submissionIds]),
        ),
      )
      .groupBy(itemCorrections.submissionId);
    return new Map(rows.map((row) => [row.submissionId, row.corrections]));
  },

  async insert(uow, c) {
    const result = await uow.tx.execute(
      sql`INSERT INTO ${itemCorrections}
            (company_id, correction_id, submission_id, correction_no, corrected_by, reason, changes)
          VALUES (${uow.context.companyId}, ${c.correctionId}, ${c.submissionId}, ${c.correctionNo},
                  ${c.correctedBy}, ${c.reason}, ${JSON.stringify(c.changes)}::jsonb)
          ON CONFLICT (company_id, correction_id) DO NOTHING`,
    );
    return result.rowCount === 1;
  },
};
