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

const LINK_PATHS = { invitation: "set-password", reset: "set-password", two_factor: "two-factor" } as const;

/** Built from configuration and the message alone, never from a request. Throws if it cannot be. */
function compose(appOrigin: string, message: EmailMessage): OutgoingEmail {
  const { kind, to } = message;
  // a line break in an address could add a header or a recipient
  if (typeof to !== "string" || /[\x00-\x1f\x7f-\x9f]/.test(to)) throw new Error("not an address");
  if (kind === "sign_in_code") {
    const { code } = message;
    if (!/^\d{6}$/.test(code)) throw new Error("not a six-digit code");
    return Object.freeze({ kind, to, code, subject: CODE_SUBJECT, text: codeText(code) });
  }
  const { token } = message;
  if (!Object.hasOwn(LINK_PATHS, kind) || typeof token !== "string" || token === "") throw new Error("no link");
  return Object.freeze({ kind, to, link: `${appOrigin}/${LINK_PATHS[kind]}#token=${encodeURIComponent(token)}` });
}

export function createEmailCapability(input: { readonly appOrigin: string; readonly transport: EmailTransport }): EmailCapability {
  const { appOrigin, transport } = input;
  return Object.freeze({
    isConfigured: () => transport !== noProviderEmailTransport,
    async send(message: EmailMessage): Promise<void> {
      let outgoing: OutgoingEmail;
      try {
        outgoing = compose(appOrigin, message);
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
