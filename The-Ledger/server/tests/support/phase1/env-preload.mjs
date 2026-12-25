// Test-owned preload for a spawned CLI (spec G1-75, G1-59). Loaded with `node --import`.
//  - GATE_PRELOAD_REPORT=<file>: writes the NAMES (never the values) of the variables set, at start and at exit.
//    The start list shows that a variable reported absent at exit was there to be removed.
//  - GATE_PRELOAD_REJECT=1: once the process has installed an unhandledRejection handler, rejects a promise
//    nobody awaits. The process must still be running then (hold a row lock, for instance).
// Both are read here, before the CLI removes what it does not need.
import { writeFileSync } from 'node:fs';
import process from 'node:process';

const report = process.env.GATE_PRELOAD_REPORT;
if (report) {
  const atStart = Object.keys(process.env);
  writeFileSync(report, JSON.stringify({ atStart }));
  process.on('exit', () => writeFileSync(report, JSON.stringify({ atStart, atExit: Object.keys(process.env) })));
}

if (process.env.GATE_PRELOAD_REJECT === '1') {
  const timer = setInterval(() => {
    if (process.listenerCount('unhandledRejection') === 0) return;
    clearInterval(timer);
    void Promise.reject(new Error('gate: forced unhandled rejection'));
  }, 5);
  timer.unref();
}
