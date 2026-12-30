import { describe, expect, it } from "vitest";
import { buildRegistries, createLogger } from "../../platform/testing/index";
import { createIdentityModule } from "../identity";
import { operationalModule } from "../operational";
import { createReviewCentreModule, unfinishedAssetsPort } from "../review_centre";
import { tenantModule } from "../tenant";
import { createInventoryModule } from "./index";

// D-39: an app that must confirm equipment at closing does not start without someone to list it.

describe("the equipment port of closing", () => {
  it("stops start-up when it is required and nothing provides it", () => {
    const start = () =>
      buildRegistries({
        modules: [
          createIdentityModule({ provideCeoReentry: true }),
          tenantModule,
          operationalModule,
          // A catalogue of its own, so that the port under test is the only one missing.
          createReviewCentreModule({ requireUnfinishedAssets: true, usageCatalogue: {} as never, requireApprovalEffects: false }),
        ],
        process: "api",
        pool: {} as never,
        logger: createLogger({ service: "api", level: "fatal" }),
        nodeEnv: "test",
      });
    expect(start).toThrow(/"review_centre\.unfinishedAssets".*no module provides it/);
  });

  it("is required or optional as the factory is told, and provided by Inventory", () => {
    const required = createReviewCentreModule({ requireUnfinishedAssets: true });
    expect(required.requiresPorts).toContain(unfinishedAssetsPort);
    expect(required.optionalPorts).not.toContain(unfinishedAssetsPort);
    expect(createReviewCentreModule().optionalPorts).toContain(unfinishedAssetsPort);
    expect(createInventoryModule().providesPorts!.map((binding) => binding.token)).toContain(unfinishedAssetsPort);
  });
});
