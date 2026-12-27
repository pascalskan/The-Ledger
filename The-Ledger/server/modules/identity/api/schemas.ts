import { z } from "zod";
import { code, token as challenge } from "../application/inputs";

// The bodies the routes read themselves (§6.2); the other use cases check their own.

/** Exactly one of a code and a recovery code. */
export const secondFactorBody = z
  .strictObject({ challenge, code: code.optional(), recoveryCode: code.optional() })
  .refine((body) => (body.code === undefined) !== (body.recoveryCode === undefined));
export const resendBody = z.strictObject({ challenge });
export const confirmReplacementBody = z.strictObject({ code });
