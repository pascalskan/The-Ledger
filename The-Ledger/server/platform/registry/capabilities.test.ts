import { describe, expect, it } from "vitest";
import { EmailDeliveryError } from "./capabilities";

describe("EmailDeliveryError", () => {
  it.each([true, false])("has the fixed message and name, refused %s, and no cause", (refused) => {
    const error = new EmailDeliveryError(refused);
    expect(error).toMatchObject({ message: "E-mail delivery failed", name: "EmailDeliveryError", refused });
    expect(error.cause).toBeUndefined();
    expect(Object.keys(error).sort()).toEqual(["name", "refused"]);
  });
});
