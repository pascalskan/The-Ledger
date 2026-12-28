import type { ErrorRequestHandler } from "express";
import type { Logger } from "pino";
import { ZodError } from "zod";
import { routeTemplate } from "../http/route-template";
import { exposedClientStatus, isErrorObject } from "../logging/error-serializer";
import { AppError, UnauthenticatedError } from "./app-error";
import { sendErrorEnvelope } from "./error-envelope";
import {
  ClientGoneError,
  PoolBusyError,
  ServiceBusyError,
  TenantStatusLookupError,
  UserAuthorityCheckError,
} from "./platform-errors";

// PS-07, Phase 0 spec §6.3. The error handler knows only AppError, ZodError, the
// body parser's errors, other http-errors-style client errors, and "anything
// else". The response carries a fixed message (an AppError's own safeMessage is
// the only message passed through), never a stack trace, database text or an
// error's own message.

interface Described {
  status: number;
  code: string;
  message: string;
  details: Record<string, unknown>;
  /** Log level for the error line; 4xx are DEBUG, 5xx are ERROR. */
  level: "debug" | "error";
  /** Set for SERVICE_BUSY raised by the platform: the Retry-After header. */
  retryAfterSeconds?: number;
}

function issueDetails(error: ZodError): Record<string, unknown> {
  const details: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join(".") : "_root";
    (details[key] ??= []).push(issue.message);
  }
  return details;
}

/** PostgreSQL's lock_not_available (55P03), on the error or up to three levels of its cause chain. */
function isLockTimeout(error: unknown, depth = 0): boolean {
  if (!isErrorObject(error)) return false;
  if ((error as { code?: unknown }).code === "55P03") return true;
  return depth < 3 && isLockTimeout((error as { cause?: unknown }).cause, depth + 1);
}

/** The PoolBusyError on the error's cause chain, up to three levels down. No other cause is looked for. */
function poolBusyCause(error: unknown, depth = 0): PoolBusyError | undefined {
  if (!isErrorObject(error)) return undefined;
  const cause = (error as { cause?: unknown }).cause;
  if (cause instanceof PoolBusyError) return cause;
  return depth < 2 ? poolBusyCause(cause, depth + 1) : undefined;
}

const INTERNAL_ERROR: Described = {
  status: 500,
  code: "INTERNAL_ERROR",
  message: "An unexpected error occurred.",
  details: {},
  level: "error",
};

function describe(error: unknown): Described {
  // First: a failed tenant-status lookup or user authority check is a 500 whatever its cause chain
  // holds (fail closed), but for one: where no connection was free for it, nothing was asked, and
  // the request is refused as SERVICE_BUSY.
  if (error instanceof TenantStatusLookupError || error instanceof UserAuthorityCheckError) {
    const busy = poolBusyCause(error);
    return busy === undefined ? INTERNAL_ERROR : describe(busy);
  }
  if (error instanceof AppError) {
    return {
      status: error.status,
      code: error.code,
      message: error.safeMessage,
      details: { ...(error.details ?? {}) },
      level: error.status >= 500 ? "error" : "debug",
      ...(error instanceof ServiceBusyError ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
    };
  }
  if (error instanceof ZodError) {
    return {
      status: 400,
      code: "VALIDATION_ERROR",
      message: "Request validation failed.",
      details: issueDetails(error),
      level: "debug",
    };
  }
  if (isLockTimeout(error)) {
    // A lock wait ended at the platform-set lock_timeout: nothing was written, retrying is safe.
    return {
      status: 503,
      code: "SERVICE_BUSY",
      message: "The service is busy. Please try again.",
      details: {},
      level: "error",
    };
  }
  if (isErrorObject(error)) {
    const type = (error as { type?: unknown }).type;

    if (type === "entity.parse.failed") {
      return {
        status: 400,
        code: "MALFORMED_JSON",
        message: "Request body is not valid JSON.",
        details: {},
        level: "debug",
      };
    }
    if (type === "entity.too.large") {
      return {
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        message: "Request body is too large.",
        details: {},
        level: "debug",
      };
    }
    if (type === "charset.unsupported" || type === "encoding.unsupported") {
      return {
        status: 415,
        code: "UNSUPPORTED_MEDIA_TYPE",
        message: "The request body's encoding is not supported.",
        details: {},
        level: "debug",
      };
    }
    // Other client errors: http-errors style (expose === true), or the router's
    // URIError for a path parameter that cannot be URL-decoded (R3-14).
    const clientStatus = exposedClientStatus(error);
    if (clientStatus !== undefined) {
      return {
        status: clientStatus,
        code: clientStatus === 400 ? "BAD_REQUEST" : "CLIENT_ERROR",
        message: "The request could not be processed.",
        details: {},
        level: "debug",
      };
    }
  }
  return INTERNAL_ERROR;
}

/**
 * The global error handler for the API, portal and health routers. Errors raised
 * by Vite or static serving are not routed here and keep Express's default.
 */
export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  return (error, req, res, _next) => {
    // Nobody is there to answer, and nothing went wrong (Phase 0 §4.11.3(g)).
    if (error instanceof ClientGoneError) return;

    const described = describe(error);
    const route = routeTemplate(req);

    // Only the serializer's safe form of an error is ever logged. A thrown value that
    // is not an Error (a string, an object) is never logged: only its type is.
    const logged = isErrorObject(error) ? { err: error } : { thrownType: typeof error };
    if (described.level === "error") {
      logger.error({ ...logged, method: req.method, route }, "Request failed");
    } else {
      logger.debug({ ...logged, status: described.status }, "Request rejected");
    }

    // If headers have already been sent, the handler only logs and ends the response.
    if (res.headersSent) {
      res.end();
      return;
    }
    if (described.status === 401) {
      const invalid = error instanceof UnauthenticatedError && error.invalidToken;
      res.setHeader("WWW-Authenticate", invalid ? 'Bearer error="invalid_token"' : "Bearer");
    }
    if (described.retryAfterSeconds !== undefined) res.setHeader("Retry-After", String(described.retryAfterSeconds));
    sendErrorEnvelope(res, described.status, described.code, described.message, described.details);
  };
}
