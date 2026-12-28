/**
 * Stand-ins for the two ports the Operational module takes from the Review Centre (Phase 3 spec 4.9; Phase 4 spec 4.8,
 * 11.2). Every app of the Phase 3 gate is built with both, so that it starts whether the module has placeholders of its
 * own or requires the ports. A row that asks something of a port passes its own fake over these.
 */
import { randomUUID } from 'node:crypto';

/** Nothing pending, no losses, no serious issue, and a timesheet id for every ended shift. */
export function portFakes() {
  return {
    pendingSubmissions: {
      countForJob: async () => ({ timesheet: 0, report: 0, expense: 0 }),
      lossesForJob: async () => [],
      unacknowledgedSeriousIssues: async () => [],
    },
    shiftEnded: { onShiftEnded: async () => randomUUID() },
  };
}
