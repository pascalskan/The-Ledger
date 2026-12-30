import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  decision,
  decisionRule,
  hidesValues,
  marksHiddenValues,
  may,
  mayRequestOn,
  reachesJob,
  rolesFor,
  type Act,
  type Ownership,
  type Person,
} from "./domain/access-policy";

const person = (role: string, userId = role): Person => ({ userId, role });
const ceo = person("ceo");
const pm = person("pm");

const EXPECTED: Record<Act, string> = {
  readRecords: "ceo pm",
  readJobTotals: "ceo pm",
  readCorrections: "ceo pm",
  requestCorrection: "ceo pm",
  approveCorrection: "ceo",
  rejectCorrection: "ceo",
  listUnexportedEntries: "ceo",
  exportPayroll: "ceo",
  downloadPayrollFile: "ceo",
  readPastExports: "ceo",
  readCorrectionsAfterExport: "ceo",
  checkUnappliedUsage: "ceo",
  reachEveryJob: "ceo",
  correctAnyClientCharge: "ceo",
  seeLabourValues: "ceo",
  statePayRate: "ceo",
  seeUnitCosts: "ceo pm",
  seeClassification: "ceo pm",
  seePayrollFacts: "ceo",
};

describe("who may do what (§4.3, §4.4)", () => {
  it("gives each act to exactly its roles, and nothing to a worker or a client", () => {
    for (const [act, roles] of Object.entries(EXPECTED) as [Act, string][]) {
      expect.soft(rolesFor(act).join(" "), act).toBe(roles);
      for (const role of ["ceo", "pm", "worker", "client", ""]) {
        expect.soft(may(role, act), `${role} ${act}`).toBe(roles.split(" ").includes(role));
      }
    }
  });

  it("keeps a manager to their own jobs", () => {
    expect([reachesJob(ceo, false), reachesJob(pm, false), reachesJob(pm, true)]).toEqual([true, false, true]);
  });

  it("leaves labour values out for a manager only", () => {
    expect([hidesValues(pm, "timesheet_entry"), hidesValues(ceo, "timesheet_entry")]).toEqual([true, false]);
    expect(hidesValues(pm, "expense_entry")).toBe(false);
    // Unit costs are the manager's too (D-43), and it is the policy that says so.
    expect([hidesValues(pm, "inventory_mutation"), hidesValues(pm, "equipment_usage_record")]).toEqual([false, false]);
    expect([marksHiddenValues(pm), marksHiddenValues(ceo)]).toEqual([true, false]);
  });
});

describe("nobody corrects their own items (D-36, D-49)", () => {
  const record = (change: Partial<Ownership> = {}): Ownership => ({
    recordType: "expense_entry",
    workerId: "someone",
    submittedBy: "someone",
    ...change,
  });

  it("refuses the worker every act, the CEO included", () => {
    const own = record({ workerId: "ceo", submittedBy: "ceo" });
    expect(mayRequestOn(ceo, own)).toBe(false);
    expect(decision(ceo, own, "pm", true)).toEqual({ allowed: false, onlyCeo: false });
    expect(mayRequestOn(pm, record({ recordType: "timesheet_entry", workerId: "pm" }))).toBe(false);
    expect(mayRequestOn(pm, record())).toBe(true);
  });

  it("never lets who entered it ask, and lets them decide another's request only as the only CEO", () => {
    for (const entered of [record({ workerId: null, submittedBy: "ceo" }), record({ submittedBy: "ceo" })]) {
      expect(mayRequestOn(ceo, entered)).toBe(false);
      expect(decisionRule(ceo, entered, "pm")).toBe("as_only_ceo");
      expect(decision(ceo, entered, "pm", true)).toEqual({ allowed: true, onlyCeo: true });
      expect(decision(ceo, entered, "pm", false)).toEqual({ allowed: false, onlyCeo: false });
      // Never their own request.
      expect(decision(ceo, entered, "ceo", true)).toEqual({ allowed: false, onlyCeo: false });
    }
  });

  it("lets a CEO correct any client charge, without the mark, and no manager their own", () => {
    for (const change of [
      { workerId: "ceo", submittedBy: "ceo" },
      { workerId: null, submittedBy: "ceo" },
    ]) {
      const line = record({ recordType: "invoice_line_item", ...change });
      expect(mayRequestOn(ceo, line)).toBe(true);
      expect(decision(ceo, line, "ceo", false)).toEqual({ allowed: true, onlyCeo: false });
    }
    expect(mayRequestOn(pm, record({ recordType: "invoice_line_item", workerId: "pm" }))).toBe(false);
    expect(mayRequestOn(pm, record({ recordType: "invoice_line_item", workerId: null, submittedBy: "pm" }))).toBe(false);
  });

  it("lets a CEO approve their own request on another's record", () => {
    expect(decision(ceo, record(), "ceo", false)).toEqual({ allowed: true, onlyCeo: false });
  });
});

describe("one place names the roles (D-43, G5-88)", () => {
  const root = path.dirname(fileURLToPath(import.meta.url));
  const offenders = readdirSync(root, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && file !== "domain/access-policy.ts")
    .filter((file) => /["'`](ceo|pm)["'`]|\.role\b\s*[!=]==?/.test(readFileSync(path.join(root, file), "utf8")));

  it("has no role literal or comparison anywhere else in the module", () => {
    expect(offenders).toEqual([]);
  });
});
