import { describe, expect, it } from "vitest";
import type { CalendarDate } from "./domain/calendar-date";
import { parseJobItemStatus, type JobItemChange, type JobItemDates } from "./domain/job-items";

describe("the two lists of a job's items", () => {
  it("keeps each list to its own dates and statuses", () => {
    const day = "2031-01-01" as CalendarDate;
    const changes: JobItemChange<"milestone">[] = [
      { dates: { targetDate: day } },
      // @ts-expect-error an issued date is a deliverable's: the milestone repository cannot be given it
      { dates: { issuedDate: day } },
    ];
    // @ts-expect-error every date of its list is required of a record
    const short: JobItemDates<"milestone"> = { targetDate: null };
    expect(changes).toHaveLength(2);
    expect(short).toBeDefined();
    expect(() => parseJobItemStatus("milestone", "approved")).toThrow("Choose one of the options.");
  });
});
