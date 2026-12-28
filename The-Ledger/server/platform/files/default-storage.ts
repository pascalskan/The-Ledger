import path from "node:path";
import type { NodeEnv } from "../config";
import { createLocalDiskStorage } from "./local-disk";
import { createRefusingFileStorage } from "./refusing";
import type { PlatformFileStorage } from "./types";

/**
 * The API outside production keeps files under `.data/files` in the working folder. Production
 * has no adapter until Phase 9 and never falls back to the disk. The worker and scripts have
 * none: a URL signed with a secret of their own would fail at the API.
 */
export function defaultFileStorage(process_: "api" | "worker" | "script", nodeEnv: NodeEnv): PlatformFileStorage {
  if (process_ !== "api" || nodeEnv === "production") return createRefusingFileStorage();
  return createLocalDiskStorage({ root: path.resolve(".data", "files"), clock: Date.now });
}
