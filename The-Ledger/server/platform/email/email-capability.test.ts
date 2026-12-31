import { afterEach, describe, expect, it, vi } from "vitest";
import { CAPABILITY_MODULES, EMAIL_KINDS, EmailDeliveryError, type EmailMessage } from "../registry/capabilities";
import { CODE_SEND_LIMIT_MS, createEmailCapability, LINK_SEND_LIMIT_MS } from "./email-capability";
import { EmailRefused, noProviderEmailTransport, type OutgoingEmail } from "./transport";

const appOrigin = "https://app.example.invalid";
const to = "person@example.invalid";
const allKinds = Object.values(EMAIL_KINDS).flat();

function capability(
  send: (message: OutgoingEmail) => Promise<void> = async () => undefined,
  kinds: readonly EmailMessage["kind"][] = allKinds,
) {
  const sent: OutgoingEmail[] = [];
  return {
    sent,
    email: createEmailCapability({
      appOrigin,
      kinds,
      transport: {
        send: (message) => {
          sent.push(message);
          return send(message);
        },
      },
    }),
  };
}

const failure = (promise: Promise<void>) =>
  promise.then(
    () => {
      throw new Error("expected a failure");
    },
    (error: unknown) => error as EmailDeliveryError,
  );

function expectFixed(error: EmailDeliveryError, refused: boolean) {
  expect(error).toBeInstanceOf(EmailDeliveryError);
  expect(error).toMatchObject({ message: "E-mail delivery failed", name: "EmailDeliveryError", refused });
  expect(error.cause).toBeUndefined();
  expect(Object.keys(error).sort()).toEqual(["name", "refused"]);
}

afterEach(() => vi.useRealTimers());

describe("the recipient is one plain address", () => {
  it.each([
    "x<victim@co.example>",
    "<person@example.invalid>",
    "a@example.invalid,b@example.invalid",
    "a@example.invalid;b@example.invalid",
    "a@example.invalid b@example.invalid",
    "person@example.invalid\r\nBcc: x@y.invalid",
    "person@localhost",
    "",
    `${"x".repeat(320)}@example.invalid`,
  ])("refuses %j, and hands nothing over", async (bad) => {
    const { email, sent } = capability();
    expectFixed(await failure(email.send({ kind: "reset", to: bad, token: "t" })), true);
    expectFixed(await failure(email.send({ kind: "sign_in_code", to: bad, code: "123456" })), true);
    expect(sent).toEqual([]);
  });
});

describe("deps.email (PA2-05)", () => {
  it.each([
    ["invitation", "set-password"],
    ["reset", "set-password"],
    ["two_factor", "two-factor"],
    ["portal_invitation", "portal/set-password"],
    ["portal_reset", "portal/set-password"],
  ] as const)("builds the %s link from the origin, with the token in the fragment", async (kind, path) => {
    const { email, sent } = capability();
    await email.send({ kind, to, token: "abc_DEF-123" });
    expect(sent).toEqual([{ kind, to, link: `${appOrigin}/${path}#token=abc_DEF-123` }]);
  });

  it.each(Object.keys(EMAIL_KINDS))("(PA6a-06) %s sends its own kinds and no other", async (module) => {
    const own = EMAIL_KINDS[module]!;
    for (const kind of allKinds) {
      const { email, sent } = capability(undefined, own);
      const message = (kind === "sign_in_code" ? { kind, to, code: "123456" } : { kind, to, token: "t" }) as EmailMessage;
      if (own.includes(kind)) await email.send(message);
      else expectFixed(await failure(email.send(message)), true);
      expect(sent.map((m) => m.kind)).toEqual(own.includes(kind) ? [kind] : []);
    }
  });

  it("(PA6a-06) the two modules share no kind, and each listed module has its kinds", () => {
    expect(new Set(allKinds).size).toBe(allKinds.length);
    expect(CAPABILITY_MODULES.email).toEqual(["identity", "portal"]);
    expect(EMAIL_KINDS.portal).toEqual(["portal_invitation", "portal_reset"]);
  });

  it("reads each field of a message once: the kind that was checked is the one sent", async () => {
    let reads = 0;
    const message = {
      get kind() {
        return (reads += 1) === 1 ? "portal_reset" : "reset";
      },
      to,
      token: "t",
    };
    const { email, sent } = capability(undefined, EMAIL_KINDS.portal);
    await email.send(message as never);
    expect(reads).toBe(1);
    expect(sent.map((m) => m.kind)).toEqual(["portal_reset"]);
  });

  it("builds the sign-in code message: a subject without the code, the three sentences, no link", async () => {
    const { email, sent } = capability();
    await email.send({ kind: "sign_in_code", to, code: "012345" });
    const message = sent[0] as Extract<OutgoingEmail, { kind: "sign_in_code" }>;
    expect(Object.keys(message).sort()).toEqual(["code", "kind", "subject", "text", "to"]);
    expect(message.subject).not.toContain("012345");
    expect(message.text).toContain("012345");
    expect(message.text).toContain("It lasts 10 minutes.");
    expect(message.text).toContain("Type it only into the sign-in screen. Nobody will ever ask you to send it or read it to them.");
    expect(message.text).toContain("If you did not try to sign in, use Forgot password on the sign-in page.");
    expect(message.text).not.toMatch(/https?:|example/);
  });

  it("is refused: true for the transport's EmailRefused and for a message that cannot be built", async () => {
    expectFixed(await failure(capability(async () => Promise.reject(new EmailRefused())).email.send({ kind: "reset", to, token: "t" })), true);
    for (const message of [
      { kind: "sign_in_code", to, code: "12345" },
      { kind: "reset", to, token: "" },
      { kind: "reset", to: `${to}\r\nBcc: other@example.invalid`, token: "t" },
      { kind: "sign_in_code", to: `${to}\u0000`, code: "123456" },
      { kind: "reset", to, token: "\uD800" },
      { kind: "toString", to, token: "t" },
    ]) {
      const { email, sent } = capability();
      expectFixed(await failure(email.send(message as never)), true);
      expect(sent).toEqual([]);
    }
  });

  it("is refused: false for every other failure, copying nothing from it", async () => {
    const marker = "SECRET-DETAIL";
    const thrown = Object.assign(new Error(marker), { name: marker, code: marker });
    for (const send of [
      () => Promise.reject(thrown),
      () => {
        throw thrown;
      },
      () => Promise.reject(marker),
    ]) {
      const error = await failure(capability(send as () => Promise<void>).email.send({ kind: "reset", to, token: "t" }));
      expectFixed(error, false);
      expect(`${error.stack} ${JSON.stringify(error)}`).not.toContain(marker);
    }
  });

  it.each([
    ["a link", { kind: "invitation", to, token: "t" }, LINK_SEND_LIMIT_MS, 30_000],
    ["a sign-in code", { kind: "sign_in_code", to, code: "123456" }, CODE_SEND_LIMIT_MS, 10_000],
  ] as const)("gives up on %s after its limit, and catches the transport's later rejection", async (_name, message, limit, expected) => {
    expect(limit).toBe(expected);
    vi.useFakeTimers();
    let rejectLate!: (reason: unknown) => void;
    const { email } = capability(() => new Promise<void>((_resolve, reject) => (rejectLate = reject)));
    let settled = false;
    const result = failure(email.send(message)).finally(() => (settled = true));
    await vi.advanceTimersByTimeAsync(limit - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expectFixed(await result, false);
    rejectLate(new EmailRefused()); // an unhandled rejection would fail the run
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is not configured with the no-provider transport, which refuses", async () => {
    const email = createEmailCapability({ appOrigin, transport: noProviderEmailTransport, kinds: allKinds });
    expect(email.isConfigured()).toBe(false);
    expectFixed(await failure(email.send({ kind: "reset", to, token: "t" })), true);
    expect(capability().email.isConfigured()).toBe(true);
  });
});
