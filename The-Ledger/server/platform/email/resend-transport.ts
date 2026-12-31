import type { Logger } from "pino";
import { isVitest } from "../config";
import { CODE_SEND_LIMIT_MS, LINK_SEND_LIMIT_MS, linkEmail } from "./email-capability";
import { EmailRefused, type EmailTransport, type OutgoingEmail } from "./transport";

// D-57, Phase 0 §4.11.3: the transport to Resend, over Node's own fetch. Nothing logged or thrown
// here holds the key, an address, a code, a link or a word of the service's answer: a failed send is
// one line with the HTTP status and a short code from the lists below.

/** No environment variable changes this. Only a caller of the factory can pass another (tests). */
export const RESEND_ENDPOINT = "https://api.resend.com/emails";

/** A little inside the capability's limits, whose race cancels nothing: the request is aborted here. */
export const RESEND_CODE_TIMEOUT_MS = CODE_SEND_LIMIT_MS - 1000;
export const RESEND_LINK_TIMEOUT_MS = LINK_SEND_LIMIT_MS - 2000;

/** The statuses that say nothing was accepted. Any other failure is unknown. */
const REFUSALS: ReadonlySet<number> = new Set([400, 401, 403, 404, 405, 422, 429]);

/** Resend's error `name`, as far as an operator needs it told apart, to our own word. */
const CODE_BY_NAME: Readonly<Record<string, string>> = {
  daily_quota_exceeded: "daily_limit",
  monthly_quota_exceeded: "monthly_limit",
  rate_limit_exceeded: "rate_limit",
  email_above_quota: "quota",
  missing_api_key: "key_rejected",
  restricted_api_key: "key_rejected",
  suspended_api_key: "key_rejected",
  invalid_api_key: "key_rejected",
  invalid_permission: "key_rejected",
};

/** Enough of an error answer to hold its name; the rest is dropped. */
const ERROR_BODY_LIMIT = 4096;

function codeOfStatus(status: number): string {
  if (status === 401) return "key_rejected";
  if (status === 403) return "not_allowed";
  if (status === 429) return "limit";
  return REFUSALS.has(status) ? "rejected" : "service_error";
}

/** The `name` of an error answer, or undefined if the body is not a small JSON object with one. */
async function errorName(response: Response): Promise<string | undefined> {
  const reader = response.body?.getReader();
  if (reader === undefined) return undefined;
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (size < ERROR_BODY_LIMIT) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
    }
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const name = (body as { name?: unknown } | null)?.name;
    return typeof name === "string" ? name : undefined;
  } catch {
    // A broken, huge or stalled body: the status alone decides. Its words go nowhere.
    return undefined;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/**
 * True when the failure is surely from before a byte of the request could leave: the name was not
 * found, or every connection attempt was refused.
 */
function neverSent(error: unknown): boolean {
  const cause = (error as { cause?: unknown } | null)?.cause as
    | { code?: unknown; syscall?: unknown; errors?: unknown }
    | undefined;
  if (cause === undefined || cause === null) return false;
  // Node gives one AggregateError when the name has several addresses and each attempt failed.
  const attempts = (Array.isArray(cause.errors) ? cause.errors : [cause]) as { code?: unknown; syscall?: unknown }[];
  return (
    attempts.length > 0 &&
    attempts.every(
      (attempt) =>
        (attempt.syscall === "getaddrinfo" && (attempt.code === "ENOTFOUND" || attempt.code === "EAI_AGAIN")) ||
        (attempt.syscall === "connect" && attempt.code === "ECONNREFUSED"),
    )
  );
}

export interface ResendTransportOptions {
  readonly apiKey: string;
  /** `address` or `Name <address>`, already checked by the configuration loader. */
  readonly from: string;
  readonly logger: Logger;
  /** Tests only. Default: RESEND_ENDPOINT. */
  readonly endpoint?: string;
  /** Tests only. */
  readonly timeouts?: { readonly codeMs: number; readonly linkMs: number };
}

export function createResendTransport(options: ResendTransportOptions): EmailTransport {
  const { apiKey, from, logger } = options;
  const endpoint = options.endpoint ?? RESEND_ENDPOINT;
  const timeouts = options.timeouts ?? { codeMs: RESEND_CODE_TIMEOUT_MS, linkMs: RESEND_LINK_TIMEOUT_MS };

  function failed(refused: boolean, code: string, status?: number): Error {
    logger.warn(
      { code, ...(status === undefined ? {} : { status }) },
      refused ? "E-mail not sent" : "E-mail may not have been sent",
    );
    return refused ? new EmailRefused() : new Error("The e-mail service did not confirm the message");
  }

  return Object.freeze({
    async send(message: OutgoingEmail): Promise<void> {
      // A test run never reaches the real service, whatever key it was given.
      if (endpoint === RESEND_ENDPOINT && isVitest()) throw failed(true, "test_run");
      const { subject, text } = message.kind === "sign_in_code" ? message : linkEmail(message.kind, message.link);
      const signal = AbortSignal.timeout(message.kind === "sign_in_code" ? timeouts.codeMs : timeouts.linkMs);
      let response: Response;
      try {
        response = await fetch(endpoint, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ from, to: [message.to], subject, text }),
          redirect: "error",
          signal,
        });
      } catch (error) {
        // The error itself is dropped: it may quote the request.
        if (signal.aborted) throw failed(false, "timeout");
        if (neverSent(error)) throw failed(true, "unreachable");
        throw failed(false, "connection");
      }
      const { status } = response;
      if (response.ok) {
        // Accepted. The body is not needed; letting it go frees the connection.
        await response.body?.cancel().catch(() => undefined);
        return;
      }
      const name = await errorName(response);
      const code = name !== undefined && Object.hasOwn(CODE_BY_NAME, name) ? CODE_BY_NAME[name]! : codeOfStatus(status);
      throw failed(REFUSALS.has(status), code, status);
    },
  });
}
