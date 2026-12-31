import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { EXTENSIONS, isFileKey, URL_LIFETIME_SECONDS } from "./keys";
import type { FileContentType, SignedFileUrl } from "./types";

// `/files-local/<key>?e=<epoch seconds>&t=<content type>&s=<bytes, uploads only>&sig=<64 hex>`
// (Phase 4 spec §6.5). The signature is the permission, and it covers the method, the key and
// every parameter. The HMAC key is made with the signer and kept in memory only.

export const ROUTE_PREFIX = "/files-local";

export interface VerifiedUrl {
  readonly key: string;
  readonly contentType: FileContentType;
  /** Uploads only. */
  readonly byteSize: number | undefined;
}

export interface UrlSigner {
  sign(
    method: "PUT" | "GET",
    key: string,
    contentType: FileContentType,
    byteSize?: number,
    lifetimeSeconds?: number,
  ): SignedFileUrl;
  /**
   * `url` is the request's raw URL below the mount point, undecoded. Null for anything that is not
   * an unexpired URL this signer made for this method.
   */
  verify(method: string, url: string): VerifiedUrl | null;
}

const EXPIRY = /^[1-9][0-9]{0,11}$/;
const SIZE = /^[1-9][0-9]{0,7}$/;
const SIGNATURE = /^[0-9a-f]{64}$/;
const TYPES = new Map(
  (Object.keys(EXTENSIONS) as FileContentType[]).map((type) => [encodeURIComponent(type), type] as const),
);

export function createUrlSigner(clock: () => number): UrlSigner {
  const secret = randomBytes(32);
  const digest = (method: string, key: string, e: string, t: string, s: string) =>
    createHmac("sha256", secret).update(["v1", method, key, e, t, s].join("\n")).digest();

  return {
    sign(method, key, contentType, byteSize, lifetimeSeconds = URL_LIFETIME_SECONDS) {
      const e = String(Math.floor(clock() / 1000) + lifetimeSeconds);
      const s = byteSize === undefined ? "" : String(byteSize);
      const size = s === "" ? "" : `&s=${s}`;
      const sig = digest(method, key, e, contentType, s).toString("hex");
      return {
        url: `${ROUTE_PREFIX}/${key}?e=${e}&t=${encodeURIComponent(contentType)}${size}&sig=${sig}`,
        method,
        expiresAt: new Date(Number(e) * 1000),
      };
    },

    verify(method, url) {
      if (method !== "PUT" && method !== "GET") return null;
      const mark = url.indexOf("?");
      if (mark < 0 || !url.startsWith("/")) return null;
      const key = url.slice(1, mark);
      if (!isFileKey(key)) return null;

      const expected = method === "PUT" ? ["e", "t", "s", "sig"] : ["e", "t", "sig"];
      const given = new Map<string, string>();
      for (const pair of url.slice(mark + 1).split("&")) {
        const equals = pair.indexOf("=");
        const name = pair.slice(0, equals);
        if (equals < 0 || !expected.includes(name) || given.has(name)) return null;
        given.set(name, pair.slice(equals + 1));
      }
      if (given.size !== expected.length) return null;

      // The form of each value first, so that no line break or odd length reaches the comparison.
      const e = given.get("e")!;
      const contentType = TYPES.get(given.get("t")!);
      const s = given.get("s") ?? "";
      const sig = given.get("sig")!;
      if (!EXPIRY.test(e) || contentType === undefined || !SIGNATURE.test(sig)) return null;
      if (method === "PUT" && !SIZE.test(s)) return null;
      if (!timingSafeEqual(Buffer.from(sig, "hex"), digest(method, key, e, contentType, s))) return null;
      if (clock() >= Number(e) * 1000) return null;
      return { key, contentType, byteSize: method === "PUT" ? Number(s) : undefined };
    },
  };
}
