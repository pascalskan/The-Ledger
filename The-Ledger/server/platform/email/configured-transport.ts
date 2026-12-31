import type { Logger } from "pino";
import type { EmailSettings, PoolSettings } from "../config";
import { createResendTransport } from "./resend-transport";
import { noProviderEmailTransport, type EmailTransport } from "./transport";

/**
 * The transport of an entry point that was given none (D-57): Resend if it is configured, else no
 * provider. A test database (its name ends in `_test`) never gets the real one, so a test that
 * loads a developer's `.env`, in this process or a child, sends nothing.
 */
export function configuredEmailTransport(
  config: { readonly email?: EmailSettings; readonly database: PoolSettings },
  logger: Logger,
): EmailTransport {
  if (config.email === undefined) return noProviderEmailTransport;
  if (config.database.database.endsWith("_test")) {
    logger.warn("E-mail is configured, but this is a test database: nothing will be sent");
    return noProviderEmailTransport;
  }
  return createResendTransport({ ...config.email, logger });
}
