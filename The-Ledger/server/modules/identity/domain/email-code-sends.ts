import { DAY_MS, HOUR_MS, MINUTE_MS, after, isWithin, within } from "./time";

// §4.15: sends of a worker's sign-in code, resends included. 1 a minute, 5 in any hour, 10 in any
// 24 hours. A definitely refused send is given back at most 10 times in 24 hours.

const SPACING_MS = MINUTE_MS;
const PER_HOUR = 5;
const PER_DAY = 10;
const REFUNDS_PER_DAY = 10;

export interface SendRecord {
  readonly sends: readonly Date[];
  /** The last send asked for, a refused one included. */
  readonly lastSendAt: Date | null;
}

/** Null if a code may be sent now, else the time from which all limits allow it. */
export function nextSendAllowedAt(record: SendRecord, now: Date): Date | null {
  const free: number[] = [];
  if (record.lastSendAt !== null && isWithin(record.lastSendAt, now, SPACING_MS)) {
    free.push(record.lastSendAt.getTime() + SPACING_MS);
  }
  for (const [ms, max] of [
    [HOUR_MS, PER_HOUR],
    [DAY_MS, PER_DAY],
  ]) {
    const counted = within(record.sends, now, ms)
      .map((time) => time.getTime())
      .sort((a, b) => a - b);
    if (counted.length >= max) free.push(counted[counted.length - max] + ms);
  }
  const latest = Math.max(now.getTime(), ...free);
  return latest > now.getTime() ? after(now, latest - now.getTime()) : null;
}

export function recordSend(record: SendRecord, now: Date): SendRecord {
  return { sends: [...within(record.sends, now, DAY_MS), now], lastSendAt: now };
}

/** Whether a refused send may be given back. The spacing stays either way. */
export function mayRefundSend(refunds: readonly Date[], now: Date): boolean {
  return within(refunds, now, DAY_MS).length < REFUNDS_PER_DAY;
}
