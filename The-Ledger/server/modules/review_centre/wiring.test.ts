import { describe, expect, it } from "vitest";
import { noCatalogue } from "./catalogue-fixture.test";
import { createReviewCentreModule, usageCataloguePort } from "./index";

// Phase 4a: the catalogue is another module's to provide, and has no default here (§4.6).

const named = (list: readonly { readonly name: string }[] | undefined) =>
  (list ?? []).filter((token) => token.name === usageCataloguePort.name).length;

describe("the usage catalogue port", () => {
  it("is required, and open to every role", () => {
    const module = createReviewCentreModule();
    expect([named(module.requiresPorts), named(module.optionalPorts)]).toEqual([1, 0]);
    expect([usageCataloguePort.name, usageCataloguePort.humanOnly ?? false]).toEqual([
      "review_centre.usageCatalogue",
      false,
    ]);
  });

  it("is only listed for a test that brings its own, so that Inventory may stand beside it", () => {
    const module = createReviewCentreModule({ usageCatalogue: noCatalogue });
    expect([named(module.requiresPorts), named(module.optionalPorts)]).toEqual([0, 1]);
  });
});
