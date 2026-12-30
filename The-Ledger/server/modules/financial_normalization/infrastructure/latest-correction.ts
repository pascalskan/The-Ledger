import { sql, type SQL } from "drizzle-orm";
import { correctionRecords } from "./schema";

/** The latest correction `name` of the record `of`, all null where it has none (§5.6). */
export const latestCorrection = (of: SQL = sql`r`, name: SQL = sql`c`) => sql`LEFT JOIN LATERAL (
  SELECT x.* FROM ${correctionRecords} AS x
   WHERE x.company_id = ${of}.company_id AND x.record_id = ${of}.record_id
   ORDER BY x.sequence DESC LIMIT 1) AS ${name} ON true`;
