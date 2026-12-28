import { describe, expect, it } from "vitest";
import { accountNotices, WARNING_THRESHOLDS, type NoticeFacts } from "./domain/warnings";

const none: NoticeFacts = { onOneJob: [], timesheets: [], handEntries: [], notices: [], entered: [] };

describe("the accounts the queue names", () => {
  const facts: NoticeFacts = {
    ...none,
    onOneJob: [{ accountId: "w", jobId: "j1" }],
    timesheets: [{ accountId: "w", jobId: "j2" }],
    handEntries: [{ accountId: "m", jobId: "j2" }],
    notices: [
      { accountId: "w", jobId: "j1", code: "items_day" },
      { accountId: "w", jobId: "j1", code: "job_items_day" },
      { accountId: "n", jobId: "j1", code: "files_day" },
    ],
    entered: [
      { workerId: "w", enteredBy: "a", jobId: "j1" },
      { workerId: "w", enteredBy: "b", jobId: "j2" },
    ],
  };

  it("has the figures of §4.15", () => {
    expect(WARNING_THRESHOLDS).toEqual({
      onOneJob: { day: 50, week: 100 },
      timesheets: { day: 30, week: 60 },
      handEntries: { day: 100, week: 200 },
    });
  });

  it("shows the CEO every warning, code and enterer", () => {
    expect(accountNotices(facts, null)).toEqual([
      { accountId: "m", jobIds: ["j2"], warning: true, limits: [], handEntries: true, enteredBy: [] },
      { accountId: "n", jobIds: ["j1"], warning: false, limits: ["files_day"], handEntries: false, enteredBy: [] },
      {
        accountId: "w", jobIds: ["j1", "j2"], warning: true, limits: ["items_day", "job_items_day"],
        handEntries: false, enteredBy: ["a", "b"],
      },
    ]);
  });

  it("shows a PM their own jobs' alone, never a code of the whole account, and no empty entry", () => {
    expect(accountNotices(facts, new Set(["j1"]))).toEqual([
      { accountId: "w", jobIds: ["j1"], warning: true, limits: ["job_items_day"], handEntries: false, enteredBy: ["a"] },
    ]);
    expect(accountNotices(facts, new Set())).toEqual([]);
  });
});
