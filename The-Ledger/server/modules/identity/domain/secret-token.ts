import { base64UrlDecode, base64UrlEncode } from "./encoding";
import { InvalidValueError } from "./errors";

// §4.1: `<company id>.<32 random bytes, base64url>`, for refresh tokens, links, set-up and
// challenges. Only the SHA-256 of the random bytes is stored.

const RANDOM_BYTES = 32;
const TOKEN_MAX = 128;
const SHAPE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/i;

export class SecretToken {
  readonly #random: Uint8Array;

  private constructor(
    readonly companyId: string,
    random: Uint8Array,
  ) {
    this.#random = Uint8Array.from(random);
  }

  static fromRandom(companyId: string, random: Uint8Array): SecretToken {
    if (random.length !== RANDOM_BYTES) {
      throw new InvalidValueError("token", "format", "A token needs 32 random bytes.");
    }
    return new SecretToken(companyId.toLowerCase(), random);
  }

  /** Null for anything else: the caller answers as for an unknown token. */
  static parse(raw: unknown): SecretToken | null {
    if (typeof raw !== "string" || raw.length > TOKEN_MAX) return null;
    const match = SHAPE.exec(raw);
    if (!match) return null;
    const random = base64UrlDecode(match[2]);
    return random === null ? null : new SecretToken(match[1].toLowerCase(), random);
  }

  /** The bytes to hash. */
  randomBytes(): Uint8Array {
    return Uint8Array.from(this.#random);
  }

  reveal(): string {
    return `${this.companyId}.${base64UrlEncode(this.#random)}`;
  }

  toString(): string {
    return "[redacted]";
  }

  toJSON(): string {
    return "[redacted]";
  }
}
