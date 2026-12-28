import { describe, expect, it } from "vitest";
import { InvalidValueError } from "./domain/errors";
import { originalWorkedTime, storedFlags, type ShiftTimes } from "./domain/shift-timesheet";

const at = (time: string) => new Date(`2026-03-02T${time}Z`);

describe("the worked time of a shift", () => {
  it.each([
    ["08:00:00.000", "08:00:00.001", 0, 1],
    ["08:00:00.000", "08:00:30.000", 0, 30],
    ["08:00:00.000", "08:01:30.500", 0, 91],
    ["08:00:00.000", "16:00:00.000", 30, 27_000],
    // A break one second short of the duration.
    ["08:00:00.000", "08:01:01.000", 1, 1],
  ])("from %s to %s less %i minutes is %i seconds", (start, end, breakMinutes, seconds) => {
    expect(originalWorkedTime(at(start), at(end), breakMinutes).seconds).toBe(seconds);
  });

  it("is never nothing", () => {
    expect(() => originalWorkedTime(at("08:00:00.000"), at("08:01:00.000"), 1)).toThrow(InvalidValueError);
  });
});

describe("the stored flags", () => {
  const times: ShiftTimes = {
    assignedAt: at("08:00:00.000"),
    startedAt: at("08:00:00.000"),
    endedAt: at("09:00:00.000"),
    removedAt: null,
    completedAt: null,
  };
  const none = { startsBeforeAssignment: false, endsAfterRemoval: false, endsAfterCompletion: false };

  it("are each false at the moment itself", () => {
    expect(storedFlags(times)).toEqual(none);
    expect(storedFlags({ ...times, removedAt: times.endedAt, completedAt: times.endedAt })).toEqual(none);
  });

  it("are each true a millisecond past it", () => {
    expect(storedFlags({ ...times, startedAt: at("07:59:59.999") })).toEqual({ ...none, startsBeforeAssignment: true });
    expect(storedFlags({ ...times, removedAt: at("08:59:59.999") })).toEqual({ ...none, endsAfterRemoval: true });
    expect(storedFlags({ ...times, completedAt: at("08:59:59.999") })).toEqual({ ...none, endsAfterCompletion: true });
  });
});
