/**
 * Reads which environment variables a child process can see (G0-36(o), spec 9.10).
 *
 * "Print the listed names from process.env and from a `node -e` grandchild,
 * which proves they were present ... then print them again from a new
 * grandchild started with the default inherited environment." Scrubbing
 * `process.env` is what changes what a new child inherits, so the grandchild is
 * started with NO explicit `env` option.
 */
import { execFileSync } from 'node:child_process';

const SNIPPET =
  "const names = JSON.parse(process.argv[1]); " +
  "process.stdout.write(JSON.stringify(Object.fromEntries(names.map((n) => [n, process.env[n] !== undefined]))));";

/** For each name: is it present in a freshly started Node process that inherits the current environment? */
export function presenceInGrandchild(names: readonly string[]): Record<string, boolean> {
  const out = execFileSync(process.execPath, ['-e', SNIPPET, JSON.stringify(names)], { encoding: 'utf8' });
  return JSON.parse(out) as Record<string, boolean>;
}

/** For each name: is it present in this process's `process.env` right now? */
export function presenceInProcess(names: readonly string[]): Record<string, boolean> {
  return Object.fromEntries(names.map((n) => [n, process.env[n] !== undefined]));
}
