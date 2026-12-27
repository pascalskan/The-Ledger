import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createSecretBox } from "./secret-box";

const key = (id: string) => ({ id, key: randomBytes(32) });
const current = key("new");
const older = key("old");
const aad = Buffer.from("company|user|secret");
const secret = randomBytes(20);

describe("the two-factor secret box (PA2-11)", () => {
  it("seals under the first key, with a fresh nonce and the tag kept, and opens again", () => {
    const box = createSecretBox([current, older]);
    const one = box.seal(secret, aad);
    const two = box.seal(secret, aad);
    expect(one.keyId).toBe("new");
    expect(one.nonce).toHaveLength(12);
    expect(one.ciphertext).toHaveLength(36);
    expect(one.ciphertext.subarray(0, 20).equals(secret)).toBe(false);
    expect(one.nonce.equals(two.nonce)).toBe(false);
    expect(box.open(one, aad).equals(secret)).toBe(true);
  });

  it("opens what an older key sealed", () => {
    const sealed = createSecretBox([older]).seal(secret, aad);
    expect(createSecretBox([current, older]).open(sealed, aad).equals(secret)).toBe(true);
  });

  it("answers one fixed error, without the input, for every way of failing", () => {
    const box = createSecretBox([current, older]);
    const sealed = box.seal(secret, aad);
    const flipped = Buffer.from(sealed.ciphertext);
    flipped[flipped.length - 1]! ^= 1;
    const cases = [
      () => box.open({ ...sealed, keyId: "gone" }, aad),
      () => box.open({ ...sealed, keyId: "old" }, aad),
      () => box.open({ ...sealed, ciphertext: flipped }, aad),
      () => box.open({ ...sealed, ciphertext: sealed.ciphertext.subarray(0, 35) }, aad),
      () => box.open({ ...sealed, ciphertext: Buffer.alloc(3) }, aad),
      () => box.open({ ...sealed, nonce: randomBytes(12) }, aad),
      () => box.open({ ...sealed, nonce: randomBytes(16) }, aad),
      () => box.open(sealed, Buffer.from("company|other|secret")),
    ];
    for (const attempt of cases) {
      let caught: unknown;
      try {
        attempt();
      } catch (error) {
        caught = error;
      }
      expect(caught).toMatchObject({ name: "SecretBoxError", message: "A sealed value could not be opened" });
      expect((caught as Error).cause).toBeUndefined();
    }
  });
});
