import { describe, expect, it } from "vitest";
import {
  createOperationalModule,
  jobClosurePort,
  operationalModule,
  pendingSubmissionsPort,
  shiftEndedPort,
  type OperationalOptions,
} from "./index";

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

describe("the ports the module requires", () => {
  const required = (options: OperationalOptions) =>
    (createOperationalModule(options).requiresPorts ?? []).map((token) => token.name);
  const pendingSubmissions = {
    countForJob: async () => ({ timesheet: 0, report: 0, expense: 0 }),
    lossesForJob: async () => [],
    unacknowledgedSeriousIssues: async () => [],
  };
  const shiftEnded = { onShiftEnded: async () => "id" };

  it("requires the Review Centre's two, each unless a fake is given", () => {
    const [user, pending, ended] = ["platform.userAuthority", pendingSubmissionsPort.name, shiftEndedPort.name];
    expect((operationalModule.requiresPorts ?? []).map((token) => token.name)).toEqual([user, pending, ended]);
    expect(required({ pendingSubmissions })).toEqual([user, ended]);
    expect(required({ shiftEnded })).toEqual([user, pending]);
    expect(required({ pendingSubmissions, shiftEnded })).toEqual([user]);
    expect(required({ pendingSubmissions: undefined, shiftEnded: undefined })).toEqual([user, pending, ended]);
  });

  it("asks them of people only, in the roles that call them", () => {
    expect([pendingSubmissionsPort.humanOnly, pendingSubmissionsPort.roles]).toEqual([true, ["ceo", "pm"]]);
    expect([shiftEndedPort.humanOnly, shiftEndedPort.roles]).toEqual([true, ["ceo", "pm", "worker"]]);
  });
});
