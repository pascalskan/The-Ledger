// RFC 4648 encodings without padding, and a constant-time comparison. Written here because
// domain/ imports nothing, Node's `crypto` and `Buffer` included.

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function encodeBits(bytes: Uint8Array, alphabet: string, width: number): string {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of Array.from(bytes)) {
    buffer = ((buffer << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= width) {
      bits -= width;
      out += alphabet[(buffer >> bits) & ((1 << width) - 1)];
    }
  }
  if (bits > 0) out += alphabet[(buffer << (width - bits)) & ((1 << width) - 1)];
  return out;
}

export function base32Encode(bytes: Uint8Array): string {
  return encodeBits(bytes, BASE32, 5);
}

export function base64UrlEncode(bytes: Uint8Array): string {
  return encodeBits(bytes, BASE64URL, 6);
}

/** Null unless the text is the one canonical encoding of its bytes. */
export function base64UrlDecode(text: string): Uint8Array | null {
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of text) {
    const value = BASE64URL.indexOf(char);
    if (value < 0) return null;
    buffer = ((buffer << 6) | value) & 0xffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  const decoded = Uint8Array.from(bytes);
  return base64UrlEncode(decoded) === text ? decoded : null;
}

export function constantTimeEqual(a: string, b: string): boolean {
  let difference = a.length ^ b.length;
  for (let i = 0; i < a.length; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}
