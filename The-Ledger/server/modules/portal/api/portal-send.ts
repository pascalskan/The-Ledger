import type { Response } from "express";
import { PORTAL_RESPONSE_SCHEMAS, type PortalRoute } from "./portal-schemas";

/**
 * The one way a signed-in client is answered. What is checked is the body as it leaves. The error
 * holds nothing of it.
 */
export function send(res: Response, route: PortalRoute, body: unknown): void {
  const leaving: unknown = JSON.parse(JSON.stringify(body));
  if (!PORTAL_RESPONSE_SCHEMAS[route].safeParse(leaving).success) {
    throw new Error(`A portal answer does not match the schema of ${route}`);
  }
  res.json(leaving);
}
