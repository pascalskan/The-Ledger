import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { TwoFactorKey } from "../config";
import type { SealedSecret } from "../registry/capabilities";

// PA2-11, Phase 0 §4.11.8: AES-256-GCM under TWO_FACTOR_KEYS. The first key seals; every key opens.

const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/** The one failure of \`open\`: an unknown key id, a wrong tag or a wrong \`aad\`. It says nothing of the input. */
export class SecretBoxError extends Error {
  constructor() {
    super("A sealed value could not be opened");
    this.name = "SecretBoxError";
  }
}

export interface SecretBox {
  seal(plaintext: Uint8Array, aad: Uint8Array): SealedSecret;
  open(sealed: SealedSecret, aad: Uint8Array): Buffer;
}

export function createSecretBox(keys: readonly TwoFactorKey[]): SecretBox {
  const current = keys[0];
  if (current === undefined) throw new Error("A secret box needs a key");
  return Object.freeze({
    seal(plaintext: Uint8Array, aad: Uint8Array): SealedSecret {
      const nonce = randomBytes(NONCE_BYTES);
      const cipher = createCipheriv("aes-256-gcm", current.key, nonce, { authTagLength: TAG_BYTES });
      cipher.setAAD(aad);
      const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
      return { keyId: current.id, nonce, ciphertext };
    },
    open({ keyId, nonce, ciphertext }: SealedSecret, aad: Uint8Array): Buffer {
      const found = keys.find((key) => key.id === keyId);
      if (found === undefined || nonce.length !== NONCE_BYTES || ciphertext.length < TAG_BYTES) throw new SecretBoxError();
      try {
        const decipher = createDecipheriv("aes-256-gcm", found.key, nonce, { authTagLength: TAG_BYTES });
        decipher.setAAD(aad);
        decipher.setAuthTag(ciphertext.subarray(ciphertext.length - TAG_BYTES));
        return Buffer.concat([decipher.update(ciphertext.subarray(0, ciphertext.length - TAG_BYTES)), decipher.final()]);
      } catch {
        throw new SecretBoxError();
      }
    },
  });
}
