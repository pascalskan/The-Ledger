import { definePort, type UnitOfWork } from "../../../platform";

// The two ports Identity defines and does not implement (§4.14): what a CEO is shown to check
// before reactivating someone. They inform and block nothing. Rates are pay data: the answer goes
// to the CEO's screen and nowhere else, never to a log, an event or an audit entry.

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
