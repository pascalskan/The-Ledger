import type { UserId } from "./ids";
import { SCHEDULE_STATUSES } from "./schedule";
import type { SiteStatus } from "./site";

// Who may see and change what (Phase 3 spec §4.3, D-25, D-28): the one place. Every repository read,
// list and update takes a `Scope`, and only this file can make one. It takes plain values, not the
// platform's context (import rule 3).
//
// Seeing and changing are apart. A row the scope does not reach is not found; a change is decided
// here, after the row has been read, so that a PM is refused and not told the row is missing.

export type ActorRole = "ceo" | "pm" | "worker";

/** The jobs a worker sees among those they hold a current assignment on (§4.3). */
export const HELD_JOB_STATUSES = SCHEDULE_STATUSES;

/** Those of them whose site's access notes and contacts a worker is given: the work is not finished. */
export const SITE_DETAIL_STATUSES = ["scheduled", "active"] as const;

/**
 * The jobs a worker taken off them may still name, by title, while their grace period runs (§4.3,
 * Q3-25). The repository reads only the caller's own removals.
 */
export const GRACE_JOB_STATUSES = ["scheduled", "active", "pending_closure"] as const;

class Reach {
  // A private member: no other object literal or class has this type.
  private readonly made = true;

  constructor(
    readonly companyId: string,
    /** Null for a public function, which no person's rights narrow. */
    readonly userId: UserId | null,
    readonly role: ActorRole | null,
    /** Clients, sites, contacts and previous addresses: the company's, or none. */
    readonly accounts: "all" | "none",
    /** Worker and PM profiles: the company's, or the actor's own. */
    readonly profiles: "all" | "own" | "none",
    /** Jobs: the company's, those the actor holds (`HELD_JOB_STATUSES`), or none. */
    readonly jobs: "all" | "held" | "none",
    /** Assignments: the company's, the actor's own current ones on the jobs they see, or none. */
    readonly assignments: "all" | "own" | "none",
    /** Requests of both kinds: the company's, those the actor made, or none. */
    readonly requests: "all" | "own" | "none",
    /**
     * Shifts and held records: the company's, the actor's own on every job, finished or left included
     * (§4.6), or none.
     */
    readonly shifts: "all" | "own" | "none",
  ) {
    Object.freeze(this);
  }
}

export type Scope = Reach;

/** What a signed-in person may see. A role that is not one of the three sees nothing. */
export function scopeOf(actor: {
  readonly role: string;
  readonly userId: UserId;
  readonly companyId: string;
}): Scope {
  const { role, userId, companyId } = actor;
  if (role === "ceo") return new Reach(companyId, userId, role, "all", "all", "all", "all", "all", "all");
  if (role === "pm") return new Reach(companyId, userId, role, "all", "all", "all", "all", "own", "all");
  // A worker reaches no site row: the address comes with their jobs, and the access notes and contacts
  // have a read of their own (`SITE_DETAIL_STATUSES`).
  if (role === "worker") return new Reach(companyId, userId, role, "none", "own", "held", "own", "none", "own");
  return new Reach(companyId, userId, null, "none", "none", "none", "none", "none", "none");
}

/**
 * For the module's public functions (§4.9), which apply no actor's scope: their caller decides who
 * may see the answer. It names no person and gives no right to change anything.
 */
export function scopeForPublicFunction(companyId: string): Scope {
  return new Reach(companyId, null, null, "all", "all", "all", "all", "none", "all");
}

/**
 * A PM changes clients they created, and clients with a site that is not archived and assigned to
 * them (D-28): every command on the client, its status included.
 */
export function mayChangeClient(
  scope: Scope,
  client: { readonly createdBy: UserId; readonly hasCurrentSiteOfActor: boolean },
): boolean {
  if (scope.role === "ceo") return true;
  return scope.role === "pm" && (client.createdBy === scope.userId || client.hasCurrentSiteOfActor);
}

/**
 * A PM changes the sites assigned to them, contacts included. The status is not asked here: a write
 * on their own archived site is refused as archived, not as forbidden.
 */
export function mayChangeSite(
  scope: Scope,
  site: { readonly assignedPmId: UserId | null; readonly status: SiteStatus },
): boolean {
  if (scope.role === "ceo") return true;
  return scope.role === "pm" && site.assignedPmId !== null && site.assignedPmId === scope.userId;
}

/** A PM changes the jobs assigned to them, with what belongs to a job; the CEO any. */
export function mayChangeJob(scope: Scope, job: { readonly assignedPmId: UserId }): boolean {
  if (scope.role === "ceo") return true;
  return scope.role === "pm" && job.assignedPmId === scope.userId;
}

/**
 * Opening a job is a change: a PM may at a site assigned to them or where they manage a job that is
 * still open, neither closed nor cancelled (D-42); the CEO at any site.
 */
export function mayOpenJobAtSite(
  scope: Scope,
  site: { readonly assignedPmId: UserId | null; readonly hasOpenJobOfActor: boolean },
): boolean {
  if (scope.role === "ceo") return true;
  return scope.role === "pm" && (site.assignedPmId === scope.userId || site.hasOpenJobOfActor);
}
