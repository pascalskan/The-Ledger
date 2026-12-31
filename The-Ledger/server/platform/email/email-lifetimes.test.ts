import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createEmailCapability, linkEmail } from "./email-capability";
import type { OutgoingEmail } from "./transport";

// D-57: the e-mail words state lifetimes that are Identity's constants, which no file outside the
// module may import (rule 2). So this test reads them from the module's source as text: a change
// of a number there, or of the words here, fails it.

const source = (file: string) => readFileSync(path.join(process.cwd(), "server/modules/identity/domain", file), "utf8");

const UNITS = { DAY_MS: [24, "hour"], HOUR_MS: [1, "hour"], MINUTE_MS: [1, "minute"] } as const;

/** `3 * DAY_MS` or `HOUR_MS`, after `name`, as the messages write it. */
function words(file: string, name: string): string {
  const match = new RegExp(`\\b${name}(?::| =) (?:(\\d+) \\* )?(DAY_MS|HOUR_MS|MINUTE_MS)[,;]`).exec(source(file));
  if (match === null) throw new Error(`${name} is not in ${file} in the form this test reads`);
  const [each, unit] = UNITS[match[2] as keyof typeof UNITS];
  const count = Number(match[1] ?? 1) * each;
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

describe("the lifetimes in the e-mail texts are Identity's", () => {
  it.each(["invitation", "reset", "two_factor"] as const)("the %s link", (purpose) => {
    const { text } = linkEmail(purpose, "https://x.invalid/l");
    expect(text).toContain(`The link lasts ${words("password-link.ts", purpose)} and works once.`);
  });

  // Phase 6a §3.1: the portal's links have the same two lifetimes as Identity's.
  it.each([
    ["portal_invitation", "invitation"],
    ["portal_reset", "reset"],
  ] as const)("the %s link lasts as Identity's %s", (kind, purpose) => {
    const { subject, text } = linkEmail(kind, "https://x.invalid/l");
    expect(text).toContain(`The link lasts ${words("password-link.ts", purpose)} and works once.`);
    expect(`${subject} ${text}`).toContain("client portal");
  });

  it("the sign-in code", async () => {
    const sent: OutgoingEmail[] = [];
    const email = createEmailCapability({
      appOrigin: "https://x.invalid",
      kinds: ["sign_in_code"],
      transport: { send: async (message) => void sent.push(message) },
    });
    await email.send({ kind: "sign_in_code", to: "a@x.invalid", code: "123456" });
    expect((sent[0] as { text: string }).text).toContain(`It lasts ${words("second-factor.ts", "EMAIL_CODE_MS")}.`);
  });
});
