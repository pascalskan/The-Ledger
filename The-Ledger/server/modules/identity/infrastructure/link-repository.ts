import { asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { tenantWhere, type UnitOfWork } from "../../../platform";
import { linkExpiry, type LinkPurpose } from "../domain/password-link";
import type { LinkRepository, LinkScope } from "../domain/repositories";
import { at, companyOf, milliseconds } from "./expressions";
import { passwordTokens } from "./schema";

// password_tokens. ledger_worker writes links too, and may not read token_hash.

const SCOPES: Readonly<Record<LinkScope, readonly LinkPurpose[]>> = {
  password: ["invitation", "reset"],
  two_factor: ["two_factor"],
  all: ["invitation", "reset", "two_factor"],
};

export const linkRepository: LinkRepository<UnitOfWork> = {
  async insertLinkToken(uow, { userId, purpose, tokenHash, addressHash }) {
    const lifetime = linkExpiry(purpose, new Date(0)).getTime();
    await uow.tx.execute(
      sql`INSERT INTO ${passwordTokens} (company_id, user_id, purpose, token_hash, address_hash, expires_at)
          VALUES (${companyOf(passwordTokens, uow)}, ${userId}, ${purpose}, ${tokenHash}, ${addressHash},
            now() + ${milliseconds(lifetime)})`,
    );
  },

  async findLinkToken(uow, tokenHash) {
    const [row] = await uow.tx
      .select({
        tokenId: passwordTokens.tokenId,
        userId: passwordTokens.userId,
        purpose: passwordTokens.purpose,
        addressHash: passwordTokens.addressHash,
        expiresAt: passwordTokens.expiresAt,
        usedAt: passwordTokens.usedAt,
        supersededAt: passwordTokens.supersededAt,
      })
      .from(passwordTokens)
      .where(tenantWhere(passwordTokens, uow.context, eq(passwordTokens.tokenHash, tokenHash)));
    return row === undefined ? null : { ...row, purpose: row.purpose as LinkPurpose };
  },

  async markLinkUsed(uow, tokenId, now) {
    const rows = await uow.tx
      .update(passwordTokens)
      .set({ usedAt: at(now) })
      .where(
        tenantWhere(
          passwordTokens,
          uow.context,
          eq(passwordTokens.tokenId, tokenId),
          isNull(passwordTokens.usedAt),
          isNull(passwordTokens.supersededAt),
        ),
      )
      .returning({ tokenId: passwordTokens.tokenId });
    return rows.length === 1;
  },

  async supersedeLinks(uow, userId, scope, now) {
    const open = tenantWhere(
      passwordTokens,
      uow.context,
      eq(passwordTokens.userId, userId),
      inArray(passwordTokens.purpose, [...SCOPES[scope]]),
      isNull(passwordTokens.usedAt),
      isNull(passwordTokens.supersededAt),
    );
    await uow.tx
      .select({ tokenId: passwordTokens.tokenId })
      .from(passwordTokens)
      .where(open)
      .orderBy(asc(passwordTokens.tokenId))
      .for("no key update");
    await uow.tx.update(passwordTokens).set({ supersededAt: at(now) }).where(open);
  },
};
