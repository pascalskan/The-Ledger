import type { AccountDetail } from "../application/account-reads";

// The staff shapes of §6.2, field by field: nothing reaches a body by being on an object.

export const accountBody = (account: Omit<AccountDetail, "siteIds">) => ({
  accountId: account.accountId,
  clientId: account.clientId,
  email: account.email,
  contactName: account.contactName,
  status: account.status,
  allSites: account.allSites,
  lastLoginAt: account.lastLoginAt,
  deactivatedAt: account.deactivatedAt,
  createdAt: account.createdAt,
  updatedAt: account.updatedAt,
});

export const accountDetailBody = (account: AccountDetail) => ({
  ...accountBody(account),
  siteIds: [...account.siteIds],
});
