import { z } from "zod";

// The bodies the routes read themselves (§6.2); the other use cases check their own.

const challenge = z.string().max(128);
const code = z.string().max(32);

/** Exactly one of a code and a recovery code. */
export const secondFactorBody = z
  .strictObject({ challenge, code: code.optional(), recoveryCode: code.optional() })
  .refine((body) => (body.code === undefined) !== (body.recoveryCode === undefined));
export const resendBody = z.strictObject({ challenge });
export const confirmReplacementBody = z.strictObject({ code });
