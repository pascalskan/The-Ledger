// What the client portal lets whom do (Phase 6a spec §4; D-43): the one place. No route, use case,
// repository, trigger or constraint names a role. Visible statuses and request steps join it when
// the jobs that read them are built.

import type { RequestStatus, RequestType } from "./request";

export type ActorRole = "ceo" | "pm" | "worker";

/** Managers, workers, clients and any other role are on no list: they reach nothing here. */
const WHO = {
  /** UC6a-01 to UC6a-05, the reads included. */
  manageAccounts: ["ceo"],
  /** UC6a-13 and UC6a-15, the reads included: a PM only for the requests routed to them. */
  handleRequests: ["ceo", "pm"],
  /** UC6a-08, the reads included: a PM only for the jobs they manage at that moment (§4.5). */
  shareDocuments: ["ceo", "pm"],
  /** UC6a-06 and UC6a-07, the reads included: a PM only for their own jobs and those jobs' crew. */
  writeClientText: ["ceo", "pm"],
} as const satisfies Record<string, readonly ActorRole[]>;

export type Act = keyof typeof WHO;

export const rolesFor = (act: Act): readonly ActorRole[] => WHO[act];

export const may = (role: string, act: Act): boolean => (WHO[act] as readonly string[]).includes(role);

/**
 * The steps of a request (§5.3): from which statuses, as read, each may be taken and where it leads.
 * A declined request is never reopened.
 */
export const REQUEST_STEPS = {
  acknowledge: { from: ["open"], to: "acknowledged" },
  start: { from: ["acknowledged"], to: "in_progress" },
  resolve: { from: ["acknowledged", "in_progress"], to: "resolved" },
  decline: { from: ["open", "acknowledged", "in_progress"], to: "declined" },
  close: { from: ["resolved"], to: "closed" },
} as const satisfies Record<string, { readonly from: readonly RequestStatus[]; readonly to: RequestStatus }>;
export type RequestStep = keyof typeof REQUEST_STEPS;

/** The types a job may be linked to (UC6a-15). */
export const JOB_LINK_TYPES: readonly RequestType[] = ["additional_service", "emergency"];

// What a portal account sees (§4.4). A site in scope is readable by what belongs to it whatever its
// status; only these are listed. A job is visible when its site is in scope and its status is one
// of these.
export const LISTED_SITE_STATUSES = ["active", "inactive"] as const;
export const VISIBLE_JOB_STATUSES = ["scheduled", "active", "pending_closure", "closed"] as const;

// Sites, jobs and crew as a client sees them (UC6a-12, §4.4).

/** A manager a client is told of, unless deactivated: as Operational's eligible manager. */
const MANAGER_ROLES: readonly string[] = ["ceo", "pm"];
export const isNamedManager = (person: { readonly role: string; readonly status: string }): boolean =>
  MANAGER_ROLES.includes(person.role) && person.status !== "deactivated";

/** Whom a client-facing name is written for. */
export const isCrewMember = (role: string): boolean => role === "worker";

/** Who among the staff writes only for the jobs they manage. */
export const isLimitedToOwnJobs = (role: string): boolean => role !== "ceo";

/** The jobs whose crew a client sees. */
export const CREW_JOB_STATUSES: readonly string[] = ["scheduled", "active"];
/** The dashboard's next jobs: work still to be done. */
export const UPCOMING_JOB_STATUSES = ["scheduled", "active"] as const;
/** The jobs on which a person is "now" (UC6a-07): closing a job leaves its assignments in place. */
export const UNFINISHED_JOB_STATUSES = ["draft", "scheduled", "active", "pending_closure"] as const;
