import { WorkedTime } from "./worked-time";

// The hours of an original timesheet, made at shift end (Phase 4 spec §3.3, §4.5).

export interface ShiftTimes {
  readonly assignedAt: Date;
  readonly startedAt: Date;
  readonly endedAt: Date;
  /** When the assignment was removed, or null. */
  readonly removedAt: Date | null;
  /** The job's completion as read at creation, or null. */
  readonly completedAt: Date | null;
}

export interface StoredFlags {
  readonly startsBeforeAssignment: boolean;
  readonly endsAfterRemoval: boolean;
  readonly endsAfterCompletion: boolean;
}

/** The flags fixed at creation. Information for the reviewer: none refuses anything. */
export function storedFlags(times: ShiftTimes): StoredFlags {
  const after = (moment: Date | null) => moment !== null && times.endedAt.getTime() > moment.getTime();
  return {
    startsBeforeAssignment: times.startedAt.getTime() < times.assignedAt.getTime(),
    endsAfterRemoval: after(times.removedAt),
    endsAfterCompletion: after(times.completedAt),
  };
}

/** The duration rounded up to a whole second, less the break. Whole milliseconds, no fraction of one. */
export function originalWorkedTime(startedAt: Date, endedAt: Date, breakMinutes: number): WorkedTime {
  return new WorkedTime(Math.ceil((endedAt.getTime() - startedAt.getTime()) / 1000) - breakMinutes * 60);
}
