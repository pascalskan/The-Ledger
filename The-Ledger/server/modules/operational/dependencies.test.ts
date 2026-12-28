import { describe, expect, it } from "vitest";
import type { ModuleDeps } from "../../platform";
import { createSharedDependencies } from "./dependencies";
import { rateRepository } from "./infrastructure/rate-repository";

// §4.4: what every use case receives holds no pay rates.

describe("createSharedDependencies", () => {
  const shared = createSharedDependencies(
    {
      ports: { get: () => ({}), find: () => undefined },
      runInTransaction: async () => undefined,
    } as unknown as ModuleDeps,
    { countForJob: async () => ({ timesheet: 0, report: 0, expense: 0 }), lossesForJob: async () => [], unacknowledgedSeriousIssues: async () => [] },
  );

  it("holds exactly these members", () => {
    expect(Object.keys(shared).sort()).toEqual([
      "assignments", "authority", "cancellationRequests", "clients", "contacts", "deliverables", "heldShifts", "jobs", "milestones", "pendingSubmissions", "pmProfiles", "previousAddresses", "run", "shifts", "sites", "users",
      "workers",
    ]);
  });

  it("does not hold the rate repository, at any depth, or one of its methods", () => {
    const reached: unknown[] = [shared, ...Object.values(shared)];
    reached.push(...reached.flatMap((value) => Object.values(value as object)));
    expect(reached).not.toContain(rateRepository);
    for (const method of Object.values(rateRepository)) expect(reached).not.toContain(method);
  });
});
