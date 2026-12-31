import { SUBSCRIBER_NAME } from "../events/subscriber-registry";
import { RegistryError } from "../registry/registry-error";
import type { RegisteredWorkerTask } from "./types";

// Phase 6 spec §4.1: task names and intervals, checked at start-up.

/** The longest delay a Node timer keeps; a longer one fires at once. */
const MAX_EVERY_MS = 2 ** 31 - 1;

/**
 * A task name is an actor component, like a subscriber name: the same pattern, and unique among
 * both. Returns frozen entries holding the name and interval as they were checked.
 */
export function createWorkerTaskList(
  registered: readonly RegisteredWorkerTask[],
  subscriberNames: readonly string[],
): readonly RegisteredWorkerTask[] {
  const taken = new Set(subscriberNames);
  return Object.freeze(
    registered.map(({ module, task }) => {
      const { name, everyMs } = task;
      if (typeof name !== "string" || !SUBSCRIBER_NAME.test(name)) {
        throw new RegistryError(`Worker task name "${String(name)}" (module "${module}") must look like <module>.<purpose>`);
      }
      if (taken.has(name)) {
        throw new RegistryError(`Worker task name "${name}" is already used by another task or a subscriber`);
      }
      taken.add(name);
      if (!Number.isSafeInteger(everyMs) || everyMs < 1 || everyMs > MAX_EVERY_MS) {
        throw new RegistryError(`Worker task "${name}" needs everyMs, a whole number of milliseconds from 1 to ${MAX_EVERY_MS}`);
      }
      if (typeof task.run !== "function") throw new RegistryError(`Worker task "${name}" has no run function`);
      return Object.freeze({ module, task: Object.freeze({ name, everyMs, run: task.run.bind(task) }) });
    }),
  );
}
