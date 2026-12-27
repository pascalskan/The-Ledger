import type { ServerResponse } from "node:http";
import { expireContext, type ExecutionContext } from "./execution-context";

/** A request's context dies when its response finishes or closes (Phase 0 §4.1). */
export function expireWithResponse(context: ExecutionContext, res: ServerResponse): void {
  const expire = () => expireContext(context);
  res.once("finish", expire);
  res.once("close", expire);
  // The client may already have gone: the response has then finished or closed, and those events
  // will not fire again.
  if (res.writableFinished || res.destroyed) expire();
}
