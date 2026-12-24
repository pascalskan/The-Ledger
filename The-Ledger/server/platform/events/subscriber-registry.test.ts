import { describe, expect, it } from "vitest";
import { buildTypeCatalogue } from "../audit/catalogue";
import type { Subscriber } from "../index";
import { RegistryError } from "../registry/registry-error";
import { createSubscriberRegistry } from "./subscriber-registry";

// PA-06 (A5a): every subscriber declares tenantStatusPolicy; there is no default (G1-77 c, e).

const catalogue = buildTypeCatalogue("event type", [{ module: "alpha", types: [{ type: "AlphaRecorded", jobRequired: false }] }]);
const handle = async () => undefined;
const base = { name: "alpha.reactor", eventTypes: ["AlphaRecorded"], handle };
const register = (subscriber: Subscriber) => () => createSubscriberRegistry([{ module: "alpha", subscriber }], catalogue);

describe("tenantStatusPolicy", () => {
  it.each(["active_only", "any"] as const)("%s is accepted and kept", (tenantStatusPolicy) => {
    const registry = register({ ...base, tenantStatusPolicy })();
    expect(registry.subscribersFor("AlphaRecorded")[0]!.subscriber.tenantStatusPolicy).toBe(tenantStatusPolicy);
  });

  it("a registration without it does not compile, and is refused at start-up", () => {
    // @ts-expect-error tenantStatusPolicy is required, with no default
    const missing: Subscriber = { name: "alpha.reactor", eventTypes: ["AlphaRecorded"], handle };
    expect(register(missing)).toThrow(RegistryError);
    expect(register(missing)).toThrow(/"alpha\.reactor" must declare tenantStatusPolicy/);
  });

  it("an unknown value does not compile, and is refused at start-up", () => {
    // @ts-expect-error only "active_only" and "any" exist
    const unknown: Subscriber = { ...base, tenantStatusPolicy: "active" };
    expect(register(unknown)).toThrow(RegistryError);
    expect(register(unknown)).toThrow(/"alpha\.reactor" must declare tenantStatusPolicy/);
  });

  it.each([null, "", "ANY", true])("%j is refused too", (value) => {
    expect(register({ ...base, tenantStatusPolicy: value as never })).toThrow(/tenantStatusPolicy/);
  });
});
