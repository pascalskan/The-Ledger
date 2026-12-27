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
  if (role === "ceo") return new Reach(companyId, userId, role, "all", "all", "all", "all", "all");
  if (role === "pm") return new Reach(companyId, userId, role, "all", "all", "all", "all", "own");
  // A worker's sites are those of the jobs they hold: that condition comes with the jobs (part 3.2),
  // and until then they reach none.
  if (role === "worker") return new Reach(companyId, userId, role, "none", "own", "held", "own", "none");
  return new Reach(companyId, userId, null, "none", "none", "none", "none", "none");
}

/**
 * For the module's public functions (§4.9), which apply no actor's scope: their caller decides who
 * may see the answer. It names no person and gives no right to change anything.
 */
export function scopeForPublicFunction(companyId: string): Scope {
  return new Reach(companyId, null, null, "all", "all", "all", "all", "none");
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

/** Worker and PM profiles, classification and labels: the CEO's alone. */
export function mayChangeProfiles(scope: Scope): boolean {
  return scope.role === "ceo";
}

// The third question of §4.3, whether the actor may open a job at a site, needs the jobs table
// (part 3.2) and goes here.
