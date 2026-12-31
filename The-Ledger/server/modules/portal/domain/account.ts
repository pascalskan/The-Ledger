// A client's one portal account (Phase 6a spec §3.1, §4.2) and the rules of its links.

export const ACCOUNT_STATUSES = ["invited", "active", "deactivated"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

/** At most this many sites in an account's list. */
export const SITES_MAX = 200;
export const CONTACT_NAME_MAX = 100;

export const LINK_PURPOSES = ["invitation", "reset"] as const;
export type LinkPurpose = (typeof LINK_PURPOSES)[number];

/** Why a session ended; the database's check holds the same list. */
export type RevocationReason =
  | "logout"
  | "password_reset"
  | "address_changed"
  | "deactivated"
  | "reactivated"
  | "sessions_ended"
  | "tenant_suspended"
  | "tenant_terminated"
  | "token_reuse"
  | "session_limit";

/** The kind of link to send for a request, from the account's status now. Null sends nothing. */
export function linkToSend(requested: LinkPurpose, status: AccountStatus): LinkPurpose | null {
  if (status === "deactivated") return null;
  if (status === "invited") return "invitation";
  return requested === "invitation" ? null : "reset";
}

export interface AccountRecord {
  readonly accountId: string;
  readonly clientId: string;
  readonly email: string;
  readonly contactName: string;
  readonly status: AccountStatus;
  readonly allSites: boolean;
  readonly lastLoginAt: Date | null;
  readonly deactivatedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** The sites an account may see: all the client's, or the ones named. */
export type SiteScope =
  | { readonly allSites: true }
  | { readonly allSites: false; readonly siteIds: readonly string[] };

/** What has to change to turn the live list into the wanted one. */
export function siteChanges(
  live: readonly string[],
  wanted: readonly string[],
): { readonly add: string[]; readonly remove: string[] } {
  const have = new Set(live);
  const want = new Set(wanted);
  return { add: [...want].filter((id) => !have.has(id)), remove: [...have].filter((id) => !want.has(id)) };
}
