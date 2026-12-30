// Who may do what, and what needs whose approval (Phase 4a spec §4.3, D-43 to D-45): the one place.
// No route, use case, repository, trigger or constraint names a role (gate row G4a-97): they ask here.

export type ActorRole = "ceo" | "pm" | "worker";

export interface Person {
  readonly userId: string;
  readonly role: ActorRole;
}

/** Everyone who is not the CEO or a PM, clients included, reaches nothing but what is listed. */
const WHO = {
  seeStock: ["ceo", "pm"],
  manageItems: ["ceo", "pm"],
  manageLocations: ["ceo", "pm"],
  moveDefaultDepot: ["ceo"],
  moveStock: ["ceo", "pm"],
  writeOff: ["ceo"],
  askForWriteOff: ["pm"],
  /** Before a PM may ever decide: settle their own request, and a store that is not theirs. */
  decideRequests: ["ceo"],
  withdrawRequests: ["pm"],
  seeRequests: ["ceo", "pm"],
  seePriceChanges: ["ceo"],
  seeAssets: ["ceo", "pm"],
  /** Each a change of the register (§4.3). A PM asks for the first and for a cost instead (D-43). */
  createAssets: ["ceo"],
  editAssets: ["ceo"],
  setAssetCosts: ["ceo"],
  retireAssets: ["ceo"],
  askForAsset: ["pm"],
  assignAssets: ["ceo", "pm"],
  maintainAssets: ["ceo", "pm"],
  seeRateChanges: ["ceo"],
  useReportCatalogue: ["worker", "pm", "ceo"],
  /** At a report's approval: asked of who names a place for a line, and of who prices the lines. */
  nameUsageLocation: ["ceo", "pm"],
  priceUsage: ["ceo", "pm"],
} as const satisfies Record<string, readonly ActorRole[]>;

export type Act = keyof typeof WHO;

export const rolesFor = (act: Act): readonly ActorRole[] => WHO[act];

export const may = (role: string, act: Act): boolean => (WHO[act] as readonly string[]).includes(role);

/** A depot, a van or a site's store, with the site's assigned manager where it is a site's. */
export interface StoreFacts {
  readonly type: "depot" | "vehicle" | "site";
  /** Null for a depot or a van, and for a site with no PM. */
  readonly sitePmId: string | null;
}

/** A PM's own: every depot and van, and the store of a site they are the assigned PM of. */
function reaches(actor: Person, store: StoreFacts): boolean {
  if (actor.role === "ceo") return true;
  if (actor.role !== "pm") return false;
  return store.type !== "site" || store.sitePmId === actor.userId;
}

/** Creating or changing a location (D-25). */
export const mayChangeStore = (actor: Person, store: StoreFacts): boolean => reaches(actor, store);

/**
 * Moving goods into or out of a place, or asking to write them off (D-45). A store of a site with no
 * PM is the CEO's.
 */
export const isStoreOpenForGoods = (actor: Person, store: StoreFacts): boolean => reaches(actor, store);

/**
 * A store named by hand for a line of usage (D-45): as for moving goods, and besides the store of the
 * job's own site, whoever manages the site. What is picked automatically is never asked about.
 */
export const mayNameForUsage = (actor: Person, store: StoreFacts, jobsOwnSite: boolean): boolean =>
  jobsOwnSite || isStoreOpenForGoods(actor, store);

/** What equipment is assigned to, as the scope rule sees it (§4.3). */
export type TargetFacts =
  | { readonly type: "worker" }
  /** `over`: the job is closed or cancelled. */
  | { readonly type: "job"; readonly pmId: string | null; readonly over: boolean }
  | { readonly type: "site"; readonly pmId: string | null };

/**
 * A new target: a PM gives equipment to any live worker, and to a job or site of their own (D-25).
 * Whether the target is still open is judged apart.
 */
export function mayAssignTo(actor: Person, target: TargetFacts): boolean {
  if (actor.role === "ceo") return true;
  if (actor.role !== "pm") return false;
  return target.type === "worker" || target.pmId === actor.userId;
}

/**
 * Ending or replacing an assignment, and completing a maintenance that ended one (§4.3, D-45): every
 * worker assignment, those of their own jobs and sites, and whatever was left on a finished job.
 */
export function mayEndAssignment(actor: Person, target: TargetFacts): boolean {
  return mayAssignTo(actor, target) || (actor.role === "pm" && target.type === "job" && target.over);
}

/** A job's mini-ledger content on a movement is hidden from another job's PM (D-46). */
export function seesJobContent(actor: Person, jobPmId: string | null): boolean {
  if (actor.role === "ceo") return true;
  return actor.role === "pm" && jobPmId !== null && jobPmId === actor.userId;
}

/** Null for everyone's requests; the person's own id when they see only theirs (§4.11). */
export const requestsSeenBy = (actor: Person): string | null =>
  may(actor.role, "decideRequests") ? null : actor.userId;

/** Withdrawing a request is its requester's (§4.17). */
export const mayWithdraw = (actor: Person, request: { readonly requestedBy: string }): boolean =>
  may(actor.role, "withdrawRequests") && request.requestedBy === actor.userId;

/** What is in force now, on a waiting request read alone: the decider's (§4.17). */
export const seesRequestFigures = (actor: Person): boolean => may(actor.role, "decideRequests");

/** A live worker (§4.8): role `worker` and not archived. An `invited` account is one. */
export function isLiveWorker(account: { readonly role: string; readonly status: string } | null | undefined): boolean {
  return account != null && account.role === "worker" && account.status !== "deactivated";
}
