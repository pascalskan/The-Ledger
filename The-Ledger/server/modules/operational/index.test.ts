import { describe, expect, it } from "vitest";
import { createOperationalModule, jobClosurePort, operationalModule } from "./index";

describe("the ports the module provides", () => {
  const names = (module: typeof operationalModule) => (module.providesPorts ?? []).map((b) => b.token.name).sort();

  it("leaves the closure port out unless it is asked for", () => {
    expect(names(operationalModule)).toEqual(["identity.archivedWork"]);
    expect(names(createOperationalModule())).toEqual(["identity.archivedWork"]);
    expect(names(createOperationalModule({ exposeClosurePort: true }))).toEqual([
      "identity.archivedWork",
      "operational.jobClosure",
    ]);
    expect([jobClosurePort.humanOnly, jobClosurePort.roles]).toEqual([true, ["ceo"]]);
  });
});
