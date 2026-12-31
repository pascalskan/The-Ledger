// PA2-05, Phase 0 §4.11.3: what the platform hands to whatever actually sends e-mail. The provider
// is Resend (D-57, resend-transport.ts), when it is configured.

/** What a transport receives. The platform has already built the link, or the subject and text. */
export type OutgoingEmail =
  | {
      readonly kind: "invitation" | "reset" | "two_factor" | "portal_invitation" | "portal_reset";
      readonly to: string;
      readonly link: string;
    }
  | {
      readonly kind: "sign_in_code";
      readonly to: string;
      readonly code: string;
      readonly subject: string;
      readonly text: string;
    };

export interface EmailTransport {
  send(message: OutgoingEmail): Promise<void>;
}

/**
 * A transport throws this ONLY on the service's definite refusal, or when it could not send at all:
 * nothing was accepted. Anything else it throws counts as unknown.
 */
export class EmailRefused extends Error {
  constructor() {
    super("The e-mail was not accepted");
    this.name = "EmailRefused";
  }
}

/** With no provider configured: `isConfigured()` is false and nothing can be sent. */
export const noProviderEmailTransport: EmailTransport = Object.freeze({
  send: async () => {
    throw new EmailRefused();
  },
});
