import pino, { type DestinationStream, type Logger } from "pino";
import type { LogLevel } from "../config";
import { createLogger } from "../logging/logger";

/**
 * A script's logger: stderr, so stdout carries only the result (Phase 1 section 5.4). The wrapper
 * makes one before the configuration loads, for the crash handlers. A file-descriptor destination,
 * which pino's on-exit hook flushes like the default.
 */
export function createScriptLogger(level: LogLevel = "info", destination: DestinationStream = pino.destination(2)): Logger {
  return createLogger({ service: "script", level, destination });
}
