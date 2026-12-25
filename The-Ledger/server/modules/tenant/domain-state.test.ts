import { describe, expect, it } from "vitest";
import {
  COMPANY_STATUSES,
  INITIAL_COMPANY_STATUS,
  nextCompanyStatus,
  parseCompanyStatus,
  type CompanyStatus,
  type LifecycleCommand,
} from "./domain/company-status";
import { InvalidTenantTransitionError, InvalidValueError, TenantNotActiveError } from "./domain/errors";

// Phase 1 spec §4.2. These tests live outside domain/ because the boundary rule for domain/ has no
// exemption for test files.

const COMMANDS: readonly LifecycleCommand[] = ["suspend", "reactivate", "terminate"];

// Every command against every status: the result, or null for a refusal.
const EXPECTED: Record<CompanyStatus, Record<LifecycleCommand, CompanyStatus | null>> = {
  active: { suspend: "suspended", reactivate: null, terminate: "terminated" },
  suspended: { suspend: null, reactivate: "active", terminate: "terminated" },
  terminated: { suspend: null, reactivate: null, terminate: null },
};

describe("company lifecycle", () => {
  for (const from of COMPANY_STATUSES) {
    for (const command of COMMANDS) {
      const to = EXPECTED[from][command];
      it(`${command} from ${from} is ${to ?? "refused"}`, () => {
        if (to !== null) {
          expect(nextCompanyStatus(from, command)).toBe(to);
          return;
        }
        let thrown: unknown;
        try {
          nextCompanyStatus(from, command);
        } catch (error) {
          thrown = error;
        }
        expect(thrown).toBeInstanceOf(InvalidTenantTransitionError);
        expect((thrown as InvalidTenantTransitionError).currentStatus).toBe(from);
      });
    }
  }

  it("allows exactly the four transitions of the state machine, over all from/to pairs", () => {
    const reachable = new Set<string>();
    for (const from of COMPANY_STATUSES) {
      for (const command of COMMANDS) {
        try {
          reachable.add(`${from}>${nextCompanyStatus(from, command)}`);
        } catch (error) {
          expect(error).toBeInstanceOf(InvalidTenantTransitionError);
        }
      }
    }
    expect([...reachable].sort()).toEqual([
      "active>suspended",
      "active>terminated",
      "suspended>active",
      "suspended>terminated",
    ]);
  });

  it("starts a company as active and parses only the three statuses", () => {
    expect(INITIAL_COMPANY_STATUS).toBe("active");
    for (const status of COMPANY_STATUSES) expect(parseCompanyStatus(status)).toBe(status);
    for (const bad of ["ACTIVE", " active", "closed", "", null, undefined, 1]) {
      expect(() => parseCompanyStatus(bad)).toThrow(InvalidValueError);
    }
  });

  it("words an inactive tenant as the platform does", () => {
    expect(new TenantNotActiveError("suspended").message).toBe("This account is suspended.");
    expect(new TenantNotActiveError("terminated").message).toBe("This account has been closed.");
  });
});
