/**
 * Marker strings for the "nothing is echoed or logged" tests (spec 9.1). Every marker is registered with the log
 * sweep: a captured line that holds one fails the file when its harness closes (G1-70).
 */
import { forbidInLogs } from '../log-capture.ts';

let sequence = 0;

/** A new marker such as `ZQX-leak-reason-3`, already forbidden in logs. */
export function marker(label: string): string {
  sequence += 1;
  const value = `ZQX-leak-${label}-${sequence}`;
  forbidInLogs(value);
  return value;
}
