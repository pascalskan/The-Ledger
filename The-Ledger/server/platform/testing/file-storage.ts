import { createLocalDiskStorage } from "../files/local-disk";
import type { PlatformFileStorage } from "../files/types";

/** `root` is a folder of the test's own; `clock` answers milliseconds since the epoch. */
export function createTestFileStorage(options: { root: string; clock?: () => number }): PlatformFileStorage {
  return createLocalDiskStorage({ root: options.root, clock: options.clock ?? Date.now });
}
