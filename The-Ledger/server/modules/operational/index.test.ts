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

  it("gives the closure port in the registered module, and in a factory's only when asked", () => {
    expect(names(operationalModule)).toEqual(["identity.archivedWork", "operational.jobClosure"]);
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
    // Required whatever the options are: no fake stands in for it.
    const reentry = "identity.ceoReentry";
    expect((operationalModule.requiresPorts ?? []).map((token) => token.name)).toEqual([user, reentry, pending, ended]);
    expect(required({ pendingSubmissions })).toEqual([user, reentry, ended]);
    expect(required({ shiftEnded })).toEqual([user, reentry, pending]);
    expect(required({ pendingSubmissions, shiftEnded })).toEqual([user, reentry]);
    expect(required({ pendingSubmissions: undefined, shiftEnded: undefined })).toEqual([user, reentry, pending, ended]);
  });

  it("asks them of people only, in the roles that call them", () => {
    expect([pendingSubmissionsPort.humanOnly, pendingSubmissionsPort.roles]).toEqual([true, ["ceo", "pm"]]);
    expect([shiftEndedPort.humanOnly, shiftEndedPort.roles]).toEqual([true, ["ceo", "pm", "worker"]]);
  });
});
