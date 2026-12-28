import { definePort, type UnitOfWork } from "../../../platform";
import type { ApiRequest } from "./context";

// Identity's ports. The first two it defines and does not implement (§4.14): what a CEO is shown to
// check before reactivating someone. They inform and block nothing. Rates are pay data: the answer
// goes to the CEO's screen and nowhere else, never to a log, an event or an audit entry. The third
// it implements itself (api/ceo-reentry.ts).

export interface PortList<T> {
  readonly items: readonly T[];
  /** The provider had more than it gave. */
  readonly truncated: boolean;
}

export interface ArchivedWork {
  /** A person with both profiles is answered as `worker`. Null does not mean never a PM. */
  readonly profile: {
    readonly type: "worker" | "pm";
    readonly classification: string | null;
    readonly baseRate: string | null;
  } | null;
  /** On jobs not closed or cancelled. */
  readonly assignments: PortList<{
    readonly assignmentId: string;
    readonly jobId: string;
    readonly jobName: string;
    /** Operational's own word, so that finished work does not look current. */
    readonly jobStatus: string;
    readonly overrideRate: string | null;
  }>;
  readonly managedJobs: PortList<{ readonly jobId: string; readonly name: string; readonly status: string }>;
  readonly managedSites: PortList<{ readonly siteId: string; readonly name: string }>;
  readonly openShift: { readonly shiftId: string; readonly startedAt: Date } | null;
}

export interface ArchivedEquipment {
  readonly assetAssignments: PortList<{
    readonly assignmentId: string;
    readonly assetId: string;
    readonly name: string;
  }>;
  readonly vans: PortList<{ readonly locationId: string; readonly name: string }>;
}

export interface ArchivedWorkPort {
  describe(uow: UnitOfWork, userId: string): Promise<ArchivedWork>;
}

export interface ArchivedEquipmentPort {
  describe(uow: UnitOfWork, userId: string): Promise<ArchivedEquipment>;
}

/** Provided by Operational from Phase 3. */
export const archivedWorkPort = definePort<ArchivedWorkPort>("identity.archivedWork", {
  humanOnly: true,
  roles: ["ceo"],
});

/** Provided by Inventory from Phase 4a. No money. */
export const archivedEquipmentPort = definePort<ArchivedEquipmentPort>("identity.archivedEquipment", {
  humanOnly: true,
  roles: ["ceo"],
});

/**
 * Always `{}`: the password hash and the enrolment stay inside Identity, and only the object
 * Identity made is accepted, in the request that made it.
 */
export type ReentryProof = object;

export interface PreparedReentry {
  /**
   * Phase 2 §4.12 steps 2 to 4, to be called with no unit open. Drops `req.body` before anything
   * else, so the caller copies both values out of it first. Refusals are the `AppError`s of
   * Identity's own routes; a recovery code is not accepted.
   */
  compare(req: ApiRequest, input: { currentPassword?: string; code?: string }): Promise<ReentryProof>;
}

export interface CeoReentry {
  /** In a short unit, closed before `compare`. */
  prepare(uow: UnitOfWork): Promise<PreparedReentry>;
  /**
   * §4.12 step 5, in the use case's unit, before anything is written. That unit runs under the
   * same context object as `prepare`'s. It takes no lock: the caller already holds the lock that
   * confirms the actor's authority there.
   */
  confirm(uow: UnitOfWork, proof: ReentryProof): Promise<void>;
}

/** The CEO's own password and authenticator code again, for another module (Phase 5 §4.15). */
export const ceoReentryPort = definePort<CeoReentry>("identity.ceoReentry", { humanOnly: true, roles: ["ceo"] });
