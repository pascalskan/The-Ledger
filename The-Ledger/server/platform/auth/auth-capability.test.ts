import { EventEmitter } from "node:events";
import { randomBytes, randomUUID } from "node:crypto";
import type { Request } from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assertLiveContext, type ExecutionContext } from "../context/execution-context";
import type { DbPool } from "../db/client";
import { createLogger } from "../logging/logger";
import { createAuthCapability, SEND_CONTEXT_LIMIT_MS } from "./auth-capability";

const capability = createAuthCapability({
  pool: {} as DbPool,
  logger: createLogger({ service: "api", level: "fatal" }),
  lockTimeoutMs: undefined,
  tokenKeys: { privateKey: {} as CryptoKey },
  twoFactorKeys: [{ id: "k1", key: randomBytes(32) }],
  passwords: { withTurn: async () => undefined as never },
});

const companyId = randomUUID();
const user = { companyId, userId: randomUUID(), role: "pm" as const };

function fakeRequest(state: { writableFinished?: boolean; destroyed?: boolean } = {}) {
  const res = Object.assign(new EventEmitter(), { writableFinished: false, destroyed: false, ...state });
  return { req: { res } as unknown as Request, res };
}

const live = (context: ExecutionContext) => {
  try {
    assertLiveContext(context);
    return true;
  } catch {
    return false;
  }
};

afterEach(() => vi.useRealTimers());

describe("contexts from deps.auth (PA2-01, G2-146)", () => {
  it("are a system actor for the company, or the verified user", () => {
    const { req } = fakeRequest();
    expect(capability.systemContext(req, companyId)).toMatchObject({ companyId, actor: { kind: "system", component: "platform.auth" } });
    expect(capability.userContext(req, user)).toMatchObject({ companyId, actor: { kind: "user", userId: user.userId, role: "pm" } });
  });

  it.each(["finish", "close"])("die when the response emits %s", (event) => {
    const { req, res } = fakeRequest();
    const contexts = [capability.systemContext(req, companyId), capability.userContext(req, user)];
    expect(contexts.map(live)).toEqual([true, true]);
    res.emit(event);
    expect(contexts.map(live)).toEqual([false, false]);
  });

  it.each([{ writableFinished: true }, { destroyed: true }])("are born dead when the response is already %o", (state) => {
    expect(live(capability.systemContext(fakeRequest(state).req, companyId))).toBe(false);
  });

  it("are refused without the response they would end with", () => {
    expect(() => capability.systemContext({} as Request, companyId)).toThrow("response");
  });

  it("refuse a company id that is not a UUID", () => {
    expect(() => capability.systemContext(fakeRequest().req, "not-a-uuid")).toThrow();
  });
});

describe("runForSend", () => {
  it("lasts after the response has closed, until the work settles", async () => {
    const { req, res } = fakeRequest();
    res.emit("close");
    res.destroyed = true;
    let held!: ExecutionContext;
    await expect(
      capability.runForSend(req, user, async (context) => {
        held = context;
        await Promise.resolve();
        return live(context);
      }),
    ).resolves.toBe(true);
    expect(live(held)).toBe(false);
  });

  it("ends the context when the work fails, synchronously or not", async () => {
    for (const work of [
      () => {
        throw new Error("boom");
      },
      async () => {
        throw new Error("boom");
      },
    ]) {
      let held!: ExecutionContext;
      await expect(
        capability.runForSend(fakeRequest().req, user, (context) => {
          held = context;
          return work() as Promise<never>;
        }),
      ).rejects.toThrow("boom");
      expect(live(held)).toBe(false);
    }
  });

  it("refuses the context as expired after 30 seconds, while the work is still running", async () => {
    vi.useFakeTimers();
    expect(SEND_CONTEXT_LIMIT_MS).toBe(30_000);
    let held!: ExecutionContext;
    let finish!: () => void;
    const running = capability.runForSend(fakeRequest().req, user, (context) => {
      held = context;
      return new Promise<void>((resolve) => (finish = resolve));
    });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(live(held)).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(live(held)).toBe(false);
    finish();
    await running;
  });
});

describe("signAccessToken", () => {
  it("refuses claims without a session id", async () => {
    await expect(capability.signAccessToken({ sub: user.userId, company_id: companyId, role: "pm" } as never)).rejects.toThrow("session");
  });
});
