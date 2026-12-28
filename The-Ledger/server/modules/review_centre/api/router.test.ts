import express, { type ErrorRequestHandler } from "express";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { AppError, type ModuleDeps } from "../../../platform";
import { noBody, noQuery, routerFor } from "./router";
import { handle } from "./errors";
import { RefusedError } from "../application/refusals";

// The role check, the empty body and query, and the errors a route answers with.

async function answers(role: string, method: string, path: string, body?: unknown) {
  const deps = { contextOf: () => ({ actor: { kind: "user", role } }) } as unknown as ModuleDeps;
  const { router, anyone, managers, ceoOnly } = routerFor(deps);
  router.post("/any", anyone, noQuery, handle(async (req, res) => { noBody(req); res.json({}); }));
  router.post("/managers", managers, handle(async (_req, res) => { res.json({}); }));
  router.post("/ceo", ceoOnly, handle(async (_req, res) => { res.json({}); }));
  router.get(
    "/limit",
    anyone,
    handle(async () => {
      throw new RefusedError("SUBMISSION_LIMIT_REACHED", { retryAfterSeconds: 90, limits: ["items_day"] });
    }),
  );
  const app = express().use(express.json(), router);
  const failed: ErrorRequestHandler = (error: AppError, _req, res, _next) => {
    res.status(error.status).json({ code: error.code, details: error.details });
  };
  app.use(failed);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
    });
    const text = await res.text();
    return { status: res.status, retryAfter: res.headers.get("retry-after"), body: text };
  } finally {
    server.close();
  }
}

describe("routerFor", () => {
  it.each([
    ["ceo", [200, 200, 200]],
    ["pm", [200, 200, 403]],
    ["worker", [200, 403, 403]],
    ["client", [403, 403, 403]],
  ])("lets a %s only where the role is listed", async (role, statuses) => {
    const found = [];
    for (const path of ["/any", "/managers", "/ceo"]) found.push((await answers(role, "POST", path)).status);
    expect(found).toEqual(statuses);
  });

  it("does not answer HEAD or OPTIONS by itself", async () => {
    for (const method of ["HEAD", "OPTIONS"]) expect((await answers("ceo", method, "/any")).status).toBe(404);
  });

  it("refuses a body or a query where none is taken, and takes an empty body", async () => {
    expect((await answers("ceo", "POST", "/any", {})).status).toBe(200);
    expect((await answers("ceo", "POST", "/any", { x: 1 })).status).toBe(400);
    expect((await answers("ceo", "POST", "/any?x=1")).status).toBe(400);
    expect((await answers("client", "POST", "/any?x=1")).status).toBe(403);
  });

  it("answers a limit with its status, details and Retry-After", async () => {
    const res = await answers("worker", "GET", "/limit");
    expect([res.status, res.retryAfter]).toEqual([429, "90"]);
    expect(JSON.parse(res.body)).toEqual({
      code: "SUBMISSION_LIMIT_REACHED",
      details: { retryAfterSeconds: 90, limits: ["items_day"] },
    });
  });
});
