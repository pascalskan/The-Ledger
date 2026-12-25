/**
 * In-memory log capture at level `debug` (spec 9.1: "In-memory log capture at level debug, so even debug
 * lines are checked").
 *
 * `capture.destination` goes to the platform's `createLogger({ destination })`. Every line the logger writes is
 * kept as raw text and as parsed JSON. The leak checks (G0-27, G0-28, G0-15, G0-46 ...) search EVERY captured
 * line, whole, for every marker, so a marker hidden in any field, at any depth, is found.
 */
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { format } from 'node:util';
import type { DestinationStream } from 'pino';
import { afterAll, afterEach } from 'vitest';

export type LogLine = Record<string, unknown> & { level?: string; message?: string };

export interface LogCapture {
  readonly destination: DestinationStream;
  /** Raw JSON text of every captured line, in order. */
  raw(): string[];
  /** Parsed lines, in order. A line that is not JSON is returned as `{ unparsed: <text> }`. */
  lines(): LogLine[];
  /** Lines at an upper-case level label (`ERROR`, `WARN` ...). */
  atLevel(level: string): LogLine[];
  /** Lines whose `message` equals `message`. */
  withMessage(message: string): LogLine[];
  /**
   * Every (marker, line) pair where `marker` occurs anywhere in the line's text, as POSITIONS only: the index of the
   * marker in `markers` and the line number. Never the marker or the line, so a failing assertion cannot print a secret.
   */
  leaks(markers: readonly string[]): Array<{ marker: number; line: number }>;
  /** Every line ever written, even those `clear()` has since dropped (for the suite-wide secret sweep). */
  everything(): string[];
  clear(): void;
}

/** Every capture created since the last sweep, so the harness can check them all for real secrets when it closes. */
export const createdCaptures: LogCapture[] = [];

/**
 * Strings no captured line may hold: markers, company names, contact details, tokens (spec 9.1, G1-70). Checked,
 * with the real secrets, when a harness closes. Vitest isolates files, so a registration stays in its file.
 */
const forbidden = new Set<string>();

export function forbidInLogs(...values: readonly string[]): void {
  for (const value of values) {
    if (value.length < 6) throw new Error('gate: a forbidden log string needs at least 6 characters, or it matches by accident');
    forbidden.add(value);
  }
}

/** The number of captured lines holding a forbidden string. A count only, like `countSecretLines`. */
export function countForbiddenLines(captures: readonly LogCapture[]): number {
  const needles = [...forbidden];
  return captures.reduce((n, capture) => n + capture.everything().filter((line) => needles.some((s) => line.includes(s))).length, 0);
}

/** Every capture of this test file, never spliced by a harness: the per-test sweep reads them all. */
const allCaptures: LogCapture[] = [];
/** How many of each capture's lines the sweep has already looked at, so one leak is reported once. */
const swept = new WeakMap<LogCapture, number>();

/** Lines holding a forbidden string among those not yet swept; marks them swept. */
export function takeForbiddenLines(captures: readonly LogCapture[] = allCaptures): number {
  const needles = [...forbidden];
  let found = 0;
  for (const capture of captures) {
    const lines = capture.everything();
    found += lines.slice(swept.get(capture) ?? 0).filter((line) => needles.some((s) => line.includes(s))).length;
    swept.set(capture, lines.length);
  }
  return found;
}

/** Takes a capture that leaks on purpose (a harness test) out of every sweep. */
export function discardCapture(capture: LogCapture): void {
  for (const list of [allCaptures, createdCaptures]) {
    const at = list.indexOf(capture);
    if (at >= 0) list.splice(at, 1);
  }
}

function sweep(): void {
  flushOutput();
  const found = takeForbiddenLines();
  if (found > 0) throw new Error(`gate: ${found} captured log line(s) hold a forbidden string (marker, name, contact detail or token); values withheld`);
}

// G1-70. Registered when a test file first imports this module (directly or through the harness), so it applies to
// every test of that file, with or without a harness. The afterAll catches lines written after the last test.
// This module can therefore only be imported under Vitest.
afterEach(sweep);
afterAll(sweep);

export function createLogCapture(): LogCapture {
  const store: string[] = [];
  const ever: string[] = []; // never cleared
  const destination: DestinationStream = {
    write(chunk: string): void {
      // pino writes one JSON object per write, newline-terminated; be tolerant of batching.
      for (const piece of String(chunk).split('\n')) {
        if (piece.trim() !== '') {
          store.push(piece);
          ever.push(piece);
        }
      }
    },
  };
  const parse = (text: string): LogLine => {
    try {
      return JSON.parse(text) as LogLine;
    } catch {
      return { unparsed: text };
    }
  };
  const capture: LogCapture = {
    destination,
    raw: () => [...store],
    everything: () => [...ever],
    lines: () => store.map(parse),
    atLevel: (level) => store.map(parse).filter((l) => l.level === level),
    withMessage: (message) => store.map(parse).filter((l) => l.message === message),
    leaks: (markers) => {
      const found: Array<{ marker: number; line: number }> = [];
      store.forEach((line, lineNumber) => {
        markers.forEach((marker, index) => {
          if (marker !== '' && line.includes(marker)) found.push({ marker: index, line: lineNumber });
        });
      });
      return found;
    },
    clear: () => {
      store.length = 0;
    },
  };
  createdCaptures.push(capture);
  allCaptures.push(capture);
  return capture;
}

/**
 * The number of captured lines that hold any of `secrets` (a secret shorter than 12 characters is only matched in
 * URL position, `:secret@`, so a common word cannot cause false alarms). Counts only: nothing here returns, prints
 * or throws a secret or a line.
 */
export function countSecretLines(captures: readonly LogCapture[], secrets: readonly string[], substrings: readonly string[] = []): number {
  // `substrings` (for example the PEM header) are matched as given, whatever their length.
  const needles = [...secrets.flatMap((s) => (s === '' ? [] : s.length >= 12 ? [s] : [`:${s}@`])), ...substrings.filter((s) => s !== '')];
  let count = 0;
  for (const capture of captures) {
    for (const line of capture.everything()) if (needles.some((n) => line.includes(n))) count += 1;
  }
  return count;
}

// --- what bypasses every destination (G1-70) ----------------------------------------------------------------------
// A logger made without a destination writes to file descriptor 1 or 2 itself (the platform's `createScriptLogger`
// does by default), and code may print. Everything this process writes there, and to the console, is copied into
// `outputCapture`, so the sweep reads it too. Spawned processes are not covered here: `spawnCli` pipes theirs.

/** Lines written past every destination by the current test file. */
export const outputCapture: LogCapture = createLogCapture();

let pending = '';
function record(text: string): void {
  pending += text;
  const end = pending.lastIndexOf('\n');
  if (end < 0) return;
  outputCapture.destination.write(pending.slice(0, end + 1));
  pending = pending.slice(end + 1);
}

function flushOutput(): void {
  if (pending !== '') outputCapture.destination.write(pending);
  pending = '';
}

function textOf(chunk: unknown, offset?: unknown, length?: unknown): string {
  if (typeof chunk === 'string') return chunk;
  if (!ArrayBuffer.isView(chunk)) return '';
  const from = typeof offset === 'number' ? offset : 0;
  return Buffer.from(chunk.buffer, chunk.byteOffset + from, typeof length === 'number' ? length : chunk.byteLength - from).toString('utf8');
}

type Recorder = { record: (text: string) => void };
const TAP = Symbol.for('ledger.gate.outputTap');
type AnyFunction = (...args: unknown[]) => unknown;

/** Wraps `target[name]` once, so that what `read` returns is recorded and the call goes through as before. */
function tap(target: object, name: string, read: (args: unknown[]) => string): void {
  const host = target as Record<string, AnyFunction>;
  const original = host[name]!;
  host[name] = function (this: unknown, ...args: unknown[]) {
    (globalThis as { [TAP]?: Recorder })[TAP]?.record(read(args));
    return original.apply(this, args);
  };
}

const shared = globalThis as { [TAP]?: Recorder };
const installed = shared[TAP] !== undefined;
shared[TAP] = { record };
if (!installed) {
  const toStandard = ([fd, chunk, offset, length]: unknown[]) => (fd === 1 || fd === 2 ? textOf(chunk, offset, length) : '');
  tap(fs, 'write', toStandard);
  tap(fs, 'writeSync', toStandard);
  tap(process.stdout, 'write', ([chunk]) => textOf(chunk));
  tap(process.stderr, 'write', ([chunk]) => textOf(chunk));
  for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace']) tap(console, method, (args) => `${format(...args)}\n`);
  syncBuiltinESMExports(); // so that `import { writeSync } from 'node:fs'` sees the wrapper too
}
