import type { Request } from "express";
import type { PlatformTokenClaims } from "../auth/jwt";
import type { ExecutionContext, PlatformRole } from "../context/execution-context";
import type { DbTransaction } from "../db/unit-of-work";

// PA2-01 and PA2-05, Phase 0 spec §4.11.3: the two members of ModuleDeps that only a module the
// platform lists here may declare. It holds their types, the list of modules allowed each and the one
// error a failed send leaves as. The members are built by commits P3a and P3b.

export type Capability = "auth" | "email";

export const CAPABILITY_MODULES: Readonly<Record<Capability, readonly string[]>> = Object.freeze({
  auth: Object.freeze(["identity"]),
  email: Object.freeze(["identity"]),
});

/** A user whose password or token the module has just verified. */
export interface VerifiedUser {
  readonly companyId: string;
  readonly userId: string;
  readonly role: PlatformRole;
}

/** A platform access token always names its session. */
export type AccessTokenClaims = PlatformTokenClaims & { readonly sid: string };

/** A two-factor secret or a sign-in code, encrypted (AES-256-GCM; the tag is kept in `ciphertext`). */
export interface SealedSecret {
  readonly keyId: string;
  readonly nonce: Buffer;
  readonly ciphertext: Buffer;
}

export interface AuthCapability {
  /** A unit with no company, for the sign-in lookup and the attempt counter. */
  runWithoutCompany<T>(work: (tx: DbTransaction) => Promise<T>): Promise<T>;
  /** A system actor's context for a company. It ends with the request's response. */
  systemContext(req: Request, companyId: string): ExecutionContext;
  /** The verified user's context. It ends with the request's response. */
  userContext(req: Request, user: VerifiedUser): ExecutionContext;
  signAccessToken(claims: AccessTokenClaims): Promise<string>;
  /** `aad` is authenticated, not stored. */
  seal(plaintext: Uint8Array, aad: Uint8Array): SealedSecret;
  /** Throws one fixed error for an unknown key id, a wrong tag or a wrong `aad`. */
  open(sealed: SealedSecret, aad: Uint8Array): Buffer;
  /**
   * For sending a sign-in code and writing what follows: the context does not end with the
   * response. It lasts until the work settles, and no longer than the specification's limit.
   */
  runForSend<T>(req: Request, user: VerifiedUser, work: (context: ExecutionContext) => Promise<T>): Promise<T>;
}

export type EmailMessage =
  | { readonly kind: "invitation" | "reset" | "two_factor"; readonly to: string; readonly token: string }
  | { readonly kind: "sign_in_code"; readonly to: string; readonly code: string };

export interface EmailCapability {
  isConfigured(): boolean;
  /** Every failure is an EmailDeliveryError. */
  send(message: EmailMessage): Promise<void>;
}

/**
 * The one error a failed send leaves as. It carries nothing from the transport but `refused`,
 * which is true only when the message was definitely not accepted.
 */
export class EmailDeliveryError extends Error {
  readonly refused: boolean;

  constructor(refused: boolean) {
    super("E-mail delivery failed");
    this.name = "EmailDeliveryError";
    this.refused = refused;
  }
}
