import { describe, expect, it } from "vitest";
import { ServiceBusyError, type UnitOfWork } from "../../platform";
import type { AuthDependencies } from "./application/auth-context";
import { createPortalAuthority } from "./application/authority";
import { requestPasswordReset } from "./application/password-links";
import type { AuthorityRecord } from "./domain/repositories";

// The rules of the port's `live` and the process limit of the reset form, without a database.

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const SESSION = "22222222-2222-4222-8222-222222222222";
const open = { open: true, lifecycleVersion: 3, clientSwitchOffs: 2 };

function authority(record: AuthorityRecord | null, client = { status: "active" as "active" | "inactive", switchOffs: 2 }) {
  const read: string[] = [];
  const port = createPortalAuthority({
    sessions: {
      readAuthority: async () => (read.push("account"), record),
    } as unknown as AuthDependencies["sessions"],
    clients: { read: async () => (read.push("client"), client), ownsSites: async () => false },
  });
  return { check: () => port.check({} as UnitOfWork, ACCOUNT, SESSION), read };
}

const of = (over: Partial<AuthorityRecord>): AuthorityRecord => ({
  clientId: "c",
  status: "active",
  session: open,
  ...over,
});

describe("the portal's authority check", () => {
  it("reads the account and session first and the client second", async () => {
    const { check, read } = authority(of({}));
    expect(await check()).toEqual({ clientId: "c", session: { live: true, tenantLifecycleVersion: 3 } });
    expect(read).toEqual(["account", "client"]);
  });

  it.each([
    ["a revoked or expired session", of({ session: { ...open, open: false } }), undefined],
    ["an invited account", of({ status: "invited" }), undefined],
    ["a deactivated account", of({ status: "deactivated" }), undefined],
    ["an inactive client", of({}), { status: "inactive" as const, switchOffs: 2 }],
    ["a client switched off since the sign-in", of({}), { status: "active" as const, switchOffs: 3 }],
  ])("is not live for %s", async (_, record, client) => {
    expect((await authority(record, client).check())?.session?.live).toBe(false);
  });

  it("answers no session, and no account, as they are", async () => {
    expect(await authority(of({ session: null })).check()).toEqual({ clientId: "c", session: null });
    expect(await authority(null).check()).toBeNull();
  });
});

it("refuses the reset form when the process's bucket is empty, before any database work", async () => {
  const lines: string[] = [];
  const deps = {
    resetBucket: { take: () => false },
    limitedLog: (line: string) => void lines.push(line),
  } as unknown as AuthDependencies;
  await expect(requestPasswordReset(deps, {} as never, { email: "a@example.com" })).rejects.toBeInstanceOf(
    ServiceBusyError,
  );
  expect(lines).toEqual(["portal_reset_rate_exhausted"]);
});
