import { z } from "zod";
import {
  buildPage,
  decodeCursor,
  NotFoundError,
  parsePageQuery,
  type ExecutionContext,
  type Page,
  ValidationError,
} from "../../../platform";
import type { AccountRecord } from "../domain/account";
import { actorFor, idOf, type Dependencies } from "./context";

// The accounts as their CEO sees them (§6.2). Never a hash or a token. A read locks nobody's row:
// the platform has checked the signed-in person for this request.

export interface AccountDetail extends AccountRecord {
  /** The live list; empty where the account sees all sites. */
  readonly siteIds: readonly string[];
}

// The database's own text of `created_at`: digits and punctuation only, so the cast cannot fail on
// a shape; a text that is not a time is refused by the pattern.
const TIME = /^\d{4}-(0\d|1[0-2])-([0-2]\d|3[01]) ([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,6})?[+-](0\d|1[0-4])(:[0-5]\d)?$/;

const realDay = (value: string): boolean => {
  const day = value.slice(0, 10);
  const time = Date.parse(`${day}T00:00:00Z`);
  return day >= "1970" && !Number.isNaN(time) && new Date(time).toISOString().startsWith(day);
};

const cursorSchema = z.strictObject({
  createdAt: z.string().max(40).regex(TIME).refine(realDay),
  accountId: z.string().uuid(),
});

const listQuery = z.strictObject({ limit: z.unknown(), cursor: z.unknown() }).partial();

export function createAccountReads(deps: Dependencies) {
  return {
    async list(context: ExecutionContext, query: Readonly<Record<string, unknown>>): Promise<Page<AccountRecord>> {
      actorFor(context, "manageAccounts");
      if (!listQuery.safeParse(query).success) {
        throw new ValidationError(undefined, { query: ["This request's query is not valid."] });
      }
      const { limit, cursor } = parsePageQuery(query);
      let after: { position: string; accountId: string } | null = null;
      if (cursor !== undefined) {
        const key = decodeCursor(cursor, cursorSchema);
        after = { position: key.createdAt, accountId: key.accountId };
      }
      const rows = await deps.run(context, (uow) => deps.accounts.list(uow, after, limit + 1));
      return buildPage(rows, limit, (row) => ({ createdAt: row.position, accountId: row.accountId }));
    },

    async get(context: ExecutionContext, accountId: unknown): Promise<AccountDetail> {
      actorFor(context, "manageAccounts");
      const id = idOf(accountId);
      return deps.run(context, async (uow) => {
        const account = await deps.accounts.find(uow, id);
        if (account === null) throw new NotFoundError();
        return { ...account, siteIds: await deps.accounts.liveSites(uow, id) };
      });
    },
  };
}

export type AccountReads = ReturnType<typeof createAccountReads>;
