import { generateKeyPairSync, randomBytes } from "node:crypto";

// Tests only: the three token keys full mode needs, fresh for each test file.

let platform: { JWT_PRIVATE_KEY: string; JWT_PUBLIC_KEY: string } | undefined;

export function testKeyEnv(): { JWT_PRIVATE_KEY: string; JWT_PUBLIC_KEY: string; PORTAL_JWT_SECRET: string } {
  if (platform === undefined) {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    platform = {
      JWT_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      JWT_PUBLIC_KEY: publicKey.export({ type: "spki", format: "pem" }).toString(),
    };
  }
  return { ...platform, PORTAL_JWT_SECRET: randomBytes(48).toString("base64") };
}
