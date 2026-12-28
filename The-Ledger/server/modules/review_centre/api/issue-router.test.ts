import express, { type ErrorRequestHandler } from "express";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import type { AppError, ModuleDeps } from "../../../platform";
import type { ReviewDependencies } from "../application/context";
import { createIssueRouter } from "./issue-router";

// A body that the parser does not read is not an absent one: a command must not run without it.

async function post(step: string, type?: string, body?: string) {
  let ran = 0;
  const deps = {
    contextOf: () => ({
      actor: { kind: "user", userId: "8f14e45f-ceea-4167-a5b3-4f2f9c1d2a10", role: "ceo" },
      causation: null,
    }),
  } as unknown as ModuleDeps;
  const shared = {
    run: () => {
      ran += 1;
      return Promise.reject(Object.assign(new Error("reached"), { status: 599 }));
    },
  } as unknown as ReviewDependencies;
  const app = express().use(express.json(), createIssueRouter(deps, shared));
  const failed: ErrorRequestHandler = (error: AppError, _req, res, _next) => {
    res.status(error.status).end();
  };
  app.use(failed);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/issues/3c59dc04-8e88-4024-a1b8-16a6a4c4f5b1/${step}`, {
      method: "POST",
      ...(body === undefined ? {} : { body, headers: { "content-type": type as string } }),
    });
    return { status: res.status, ran };
  } finally {
    server.close();
  }
}

describe.each(["acknowledge", "start", "resolve", "close"])("POST /issues/:issueId/%s", (step) => {
  it.each([
    ["text/plain", "Replaced the valve."],
    ["application/x-www-form-urlencoded", "reason=duplicate"],
  ])("refuses a %s body before anything runs", async (type, body) => {
    expect(await post(step, type, body)).toEqual({ status: 400, ran: 0 });
  });

  it("takes no body and a JSON one", async () => {
    expect((await post(step)).ran).toBe(1);
    expect((await post(step, "application/json", "{}")).ran).toBe(1);
  });
});
