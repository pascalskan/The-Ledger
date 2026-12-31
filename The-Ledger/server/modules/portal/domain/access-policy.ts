// What the client portal lets whom do (Phase 6a spec §4; D-43): the one place. No route, use case,
// repository, trigger or constraint names a role. Visible statuses and request steps join it when
// the jobs that read them are built.

export type ActorRole = "ceo" | "pm" | "worker";

/** Managers, workers, clients and any other role are on no list: they reach nothing here. */
const WHO = {
  /** UC6a-01 to UC6a-05, the reads included. */
  manageAccounts: ["ceo"],
  /** UC6a-13 and UC6a-15, the reads included: a PM only for the requests routed to them. */
  handleRequests: ["ceo", "pm"],
} as const satisfies Record<string, readonly ActorRole[]>;

export type Act = keyof typeof WHO;

export const rolesFor = (act: Act): readonly ActorRole[] => WHO[act];

export const may = (role: string, act: Act): boolean => (WHO[act] as readonly string[]).includes(role);

// What a portal account sees (§4.4). A site in scope is readable by what belongs to it whatever its
// status; only these are listed. A job is visible when its site is in scope and its status is one
// of these.
export const LISTED_SITE_STATUSES = ["active", "inactive"] as const;
export const VISIBLE_JOB_STATUSES = ["scheduled", "active", "pending_closure", "closed"] as const;
