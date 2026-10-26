/**
 * In-memory log capture at level `debug` (spec 9.1: "In-memory log capture at level debug, so even debug
 * lines are checked").
 *
 * `capture.destination` goes to the platform's `createLogger({ destination })`. Every line the logger writes is
 * kept as raw text and as parsed JSON. The leak checks (G0-27, G0-28, G0-15, G0-46 ...) search EVERY captured
 * line, whole, for every marker, so a marker hidden in any field, at any depth, is found.
 */
import type { DestinationStream } from 'pino';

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
  /** Every (marker, line) pair where `marker` occurs anywhere in the line's text. */
  leaks(markers: readonly string[]): Array<{ marker: string; line: string }>;
  clear(): void;
}

export function createLogCapture(): LogCapture {
  const store: string[] = [];
  const destination: DestinationStream = {
    write(chunk: string): void {
      // pino writes one JSON object per write, newline-terminated; be tolerant of batching.
      for (const piece of String(chunk).split('\n')) {
        if (piece.trim() !== '') store.push(piece);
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
  return {
    destination,
    raw: () => [...store],
    lines: () => store.map(parse),
    atLevel: (level) => store.map(parse).filter((l) => l.level === level),
    withMessage: (message) => store.map(parse).filter((l) => l.message === message),
    leaks: (markers) => {
      const found: Array<{ marker: string; line: string }> = [];
      for (const line of store) {
        for (const marker of markers) if (marker !== '' && line.includes(marker)) found.push({ marker, line });
      }
      return found;
    },
    clear: () => {
      store.length = 0;
    },
  };
}
