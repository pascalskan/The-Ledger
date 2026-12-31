import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { EventEnvelope, UnitOfWork } from "../../platform";
import type { AccountStatus } from "./domain/account";
import { sendPortalLink } from "./application/delivery";
import { revokeTenantSessions } from "./application/tenant-sessions";
import type { WorkerDependencies } from "./application/context";

// §4.6: the portal's subscriber does what Identity's delivery does, the provider being off included.

interface Account {
  email: string;
  status: AccountStatus;
  updatedAt?: Date;
}

function world(account: Account | null, options: { configured?: boolean; during?: () => void } = {}) {
  const sent: { kind: string; to: string; token?: string }[] = [];
  const stored: { purpose: string; tokenHash: Buffer; lifetimeMs: number }[] = [];
  const calls: string[] = [];
  const info = vi.fn();
  const current = { account };
  const deps = {
    logger: { info },
    email: {
      isConfigured: () => options.configured ?? true,
      async send(message: { kind: string; to: string; token?: string }) {
        sent.push(message);
        options.during?.();
      },
    },
    accounts: {
      find: async () => (current.account === null ? null : { updatedAt: new Date(0), ...current.account }),
      readNow: async () => new Date(),
    },
    links: {
      hold: async () => undefined,
      supersedeAll: async () => void calls.push("supersede"),
      async insert(_uow: unknown, link: { purpose: string; tokenHash: Buffer; lifetimeMs: number }) {
        calls.push("insert");
        stored.push(link);
      },
    },
  } as unknown as WorkerDependencies;
  return { deps, sent, stored, calls, info, current };
}

const companyId = randomUUID();
const event = (purpose: string) =>
  ({ companyId, payload: { accountId: randomUUID(), purpose } }) as unknown as EventEnvelope;
const uow = {} as UnitOfWork;

describe("portal.sendLink", () => {
  it("sends an invitation of its own kind, then supersedes the old links and stores the new one", async () => {
    const w = world({ email: "bea@example.com", status: "invited" });
    await sendPortalLink(w.deps, event("invitation"), uow);
    expect(w.sent.map((message) => [message.kind, message.to])).toEqual([["portal_invitation", "bea@example.com"]]);
    expect(w.sent[0].token?.startsWith(`${companyId}.`)).toBe(true);
    expect(w.calls).toEqual(["supersede", "insert"]);
    expect(w.stored[0]).toMatchObject({ purpose: "invitation", lifetimeMs: 72 * 3_600_000 });
    expect(w.stored[0].tokenHash).toHaveLength(32);
  });

  it("sends a reset that lasts an hour to an active account", async () => {
    const w = world({ email: "bea@example.com", status: "active" });
    await sendPortalLink(w.deps, event("reset"), uow);
    expect(w.sent[0].kind).toBe("portal_reset");
    expect(w.stored[0]).toMatchObject({ purpose: "reset", lifetimeMs: 3_600_000 });
  });

  it("with no provider logs that the link was not sent, without an address, and finishes", async () => {
    const w = world({ email: "bea@example.com", status: "invited" }, { configured: false });
    await sendPortalLink(w.deps, event("invitation"), uow);
    expect(w.sent).toEqual([]);
    expect(w.calls).toEqual([]);
    expect(w.info).toHaveBeenCalledWith(expect.anything(), "password_link_not_sent");
    expect(JSON.stringify(w.info.mock.calls)).not.toContain("example.com");
  });

  it("sends nothing to a deactivated or unknown account", async () => {
    for (const account of [null, { email: "bea@example.com", status: "deactivated" as const }]) {
      const w = world(account);
      await sendPortalLink(w.deps, event("invitation"), uow);
      expect(w.sent).toEqual([]);
    }
  });

  it("fails, to be retried, when the account was written while it was sending", async () => {
    const w = world(
      { email: "bea@example.com", status: "invited" },
      { during: () => void (w.current.account = { ...w.current.account!, updatedAt: new Date(1) }) },
    );
    await expect(sendPortalLink(w.deps, event("invitation"), uow)).rejects.toThrow("written while");
    expect(w.sent).toHaveLength(1);
    expect(w.calls).toEqual([]);
  });

  it("stores nothing when the address changed while it was sending", async () => {
    const account: Account = { email: "bea@example.com", status: "invited" };
    const w = world(account, {
      during: () => {
        w.current.account = { ...account, email: "new@example.com" };
      },
    });
    await sendPortalLink(w.deps, event("invitation"), uow);
    expect(w.sent).toHaveLength(1);
    expect(w.calls).toEqual([]);
  });
});

// Plan 1.0.1, G6a-34.
describe("portal.sendLink when a send does not arrive as a link", () => {
  it("leaves every try to be retried and stores no token, so that the old link stays", async () => {
    const w = world({ email: "bea@example.com", status: "invited" }, {
      during: () => {
        throw new Error("the service did not answer");
      },
    });
    for (let tried = 0; tried < 5; tried += 1) {
      await expect(sendPortalLink(w.deps, event("invitation"), uow)).rejects.toThrow("did not answer");
    }
    expect(w.sent).toHaveLength(5);
    expect(w.calls).toEqual([]);
  });

  it("stores nothing when the account was deactivated while it was sending", async () => {
    const account: Account = { email: "bea@example.com", status: "invited" };
    const w = world(account, {
      during: () => {
        w.current.account = { ...account, status: "deactivated" };
      },
    });
    await sendPortalLink(w.deps, event("invitation"), uow);
    expect(w.sent).toHaveLength(1);
    expect(w.calls).toEqual([]);
  });
});

describe("portal.revokeTenantSessions", () => {
  const run = async (count: number) => {
    const append = vi.fn();
    const revokeStale = vi.fn(async () => count);
    await revokeTenantSessions(
      { sessions: { revokeStale }, accounts: { readNow: async () => new Date(0) } } as unknown as WorkerDependencies,
      { companyId, eventType: "TenantSuspended", payload: { lifecycleVersion: 3 } } as unknown as EventEnvelope,
      { audit: { append } } as unknown as UnitOfWork,
    );
    return { append, revokeStale };
  };

  it("revokes the sessions older than the event's version and records how many", async () => {
    const { append, revokeStale } = await run(2);
    expect(revokeStale).toHaveBeenCalledWith(expect.anything(), 3, "tenant_suspended", new Date(0));
    expect(append).toHaveBeenCalledWith(
      expect.objectContaining({ entryType: "client_portal_sessions_ended", metadata: { count: 2, lifecycleVersion: 3 } }),
    );
  });

  it("writes nothing when there was none", async () => {
    expect((await run(0)).append).not.toHaveBeenCalled();
  });
});
