import { isPlainAddress } from "../config";
import { EmailDeliveryError, type EmailCapability, type EmailMessage } from "../registry/capabilities";
import { EmailRefused, noProviderEmailTransport, type EmailTransport, type OutgoingEmail } from "./transport";

// PA2-05, Phase 0 §4.11.3: `deps.email`, a link builder over a transport. Nothing here logs an
// address, a token, a code or a link, and every failure leaves as EmailDeliveryError.

export const LINK_SEND_LIMIT_MS = 30_000;
export const CODE_SEND_LIMIT_MS = 10_000;

const CODE_SUBJECT = "Your sign-in code";
const codeText = (code: string) =>
  [
    `Your sign-in code is ${code}. It lasts 10 minutes.`,
    "Type it only into the sign-in screen. Nobody will ever ask you to send it or read it to them.",
    "If you did not try to sign in, use Forgot password on the sign-in page.",
  ].join("\n\n");

/**
 * The words of the five link messages (Phase 0 §4.11.3), for a transport: the message it is
 * handed holds the link alone. The lifetimes are Phase 2's (identity's `domain/password-link.ts`),
 * the portal's two included (Phase 6a §3.1).
 * No company, no person, nothing about the business.
 */
const LINK_EMAILS = {
  invitation: {
    subject: "Set your password for The Ledger",
    what: "You have been invited to The Ledger. Open this link to set your password:",
    lasts: "72 hours",
    unexpected: "If you did not expect this, ignore this message.",
  },
  reset: {
    subject: "Reset your password for The Ledger",
    what: "Open this link to set a new password for The Ledger:",
    lasts: "1 hour",
    unexpected: "If you did not ask for this, ignore this message. Your password has not changed.",
  },
  two_factor: {
    subject: "Set up two-step sign-in for The Ledger",
    what: "Open this link to set up two-step sign-in for The Ledger:",
    lasts: "1 hour",
    unexpected: "If you did not expect this, do not open the link. Use Forgot password on the sign-in page.",
  },
  portal_invitation: {
    subject: "Set your password for The Ledger client portal",
    what: "You have been invited to The Ledger client portal. Open this link to set your password:",
    lasts: "72 hours",
    unexpected: "If you did not expect this, ignore this message.",
  },
  portal_reset: {
    subject: "Reset your password for The Ledger client portal",
    what: "Open this link to set a new password for The Ledger client portal:",
    lasts: "1 hour",
    unexpected: "If you did not ask for this, ignore this message. Your password has not changed.",
  },
} as const;

export function linkEmail(kind: keyof typeof LINK_EMAILS, link: string): { subject: string; text: string } {
  const { subject, what, lasts, unexpected } = LINK_EMAILS[kind];
  const rules = `The link lasts ${lasts} and works once. Nobody will ever ask you to send it to them.`;
  return { subject, text: [what, link, rules, unexpected].join("\n\n") };
}

const LINK_PATHS = {
  invitation: "set-password",
  reset: "set-password",
  two_factor: "two-factor",
  portal_invitation: "portal/set-password",
  portal_reset: "portal/set-password",
} as const;

/** Built from configuration and the message alone, never from a request. Throws if it cannot be. */
function compose(appOrigin: string, message: EmailMessage): OutgoingEmail {
  const { kind, to } = message;
  // `x<other@co>`, a list or a line break could add a header or send to somebody else
  if (typeof to !== "string" || !isPlainAddress(to)) throw new Error("not an address");
  if (kind === "sign_in_code") {
    const { code } = message;
    if (!/^\d{6}$/.test(code)) throw new Error("not a six-digit code");
    return Object.freeze({ kind, to, code, subject: CODE_SUBJECT, text: codeText(code) });
  }
  const { token } = message;
  if (!Object.hasOwn(LINK_PATHS, kind) || typeof token !== "string" || token === "") throw new Error("no link");
  return Object.freeze({ kind, to, link: `${appOrigin}/${LINK_PATHS[kind]}#token=${encodeURIComponent(token)}` });
}

export function createEmailCapability(input: {
  readonly appOrigin: string;
  readonly transport: EmailTransport;
  /** The kinds this module may send; any other is refused and nothing is handed over. */
  readonly kinds: readonly EmailMessage["kind"][];
}): EmailCapability {
  const { appOrigin, transport, kinds } = input;
  return Object.freeze({
    isConfigured: () => transport !== noProviderEmailTransport,
    async send(message: EmailMessage): Promise<void> {
      let outgoing: OutgoingEmail;
      try {
        // Each named field is read once: what is checked is what is composed.
        const { kind, to, token, code } = message as Partial<Record<"kind" | "to" | "token" | "code", unknown>>;
        const copy = { kind, to, token, code } as unknown as EmailMessage;
        if (!kinds.includes(copy.kind)) throw new Error("not this module's message");
        outgoing = compose(appOrigin, copy);
      } catch {
        throw new EmailDeliveryError(true); // nothing was handed over
      }
      const limit = outgoing.kind === "sign_in_code" ? CODE_SEND_LIMIT_MS : LINK_SEND_LIMIT_MS;
      let timer: NodeJS.Timeout | undefined;
      try {
        // `race` also handles a rejection that arrives after the limit has passed.
        await Promise.race([
          Promise.resolve().then(() => transport.send(outgoing)),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => reject(new Error("timed out")), limit);
          }),
        ]);
      } catch (error) {
        throw new EmailDeliveryError(error instanceof EmailRefused);
      } finally {
        clearTimeout(timer);
      }
    },
  });
}
