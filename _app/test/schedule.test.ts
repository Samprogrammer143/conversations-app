// When automations run, and the words for it.
import { describe, expect, it } from "vitest";
import { describeSchedule, describeWhen, isSchedule, lastDue, nextRun } from "../src/shared/schedule";

// Tue 16 Dec 2026, 10:30 local.
const at = (d: number, h = 10, m = 30, mo = 11) => new Date(2026, mo, d, h, m, 0, 0);

describe("next run", () => {
  it("every day: later today, or tomorrow once it has passed", () => {
    expect(nextRun({ kind: "daily", time: "12:00" }, at(16))).toEqual(at(16, 12, 0));
    expect(nextRun({ kind: "daily", time: "08:00" }, at(16))).toEqual(at(17, 8, 0));
    expect(nextRun({ kind: "daily", time: "10:30" }, at(16))).toEqual(at(17, 10, 30));
  });
  it("weekdays skip the weekend", () => {
    // Fri 18 Dec after 08:00: Monday 21.
    expect(nextRun({ kind: "weekdays", time: "08:00" }, at(18))).toEqual(at(21, 8, 0));
    expect(nextRun({ kind: "weekdays", time: "08:00" }, at(16))).toEqual(at(17, 8, 0));
  });
  it("one day a week, one date a month (across the year)", () => {
    expect(nextRun({ kind: "weekly", day: 1, time: "09:00" }, at(16))).toEqual(at(21, 9, 0));
    expect(nextRun({ kind: "monthly", date: 1, time: "08:00" }, at(16))).toEqual(new Date(2027, 0, 1, 8, 0));
  });
  it("every few hours, from midnight", () => {
    expect(nextRun({ kind: "hours", every: 2 }, at(16))).toEqual(at(16, 12, 0));
    expect(nextRun({ kind: "hours", every: 1 }, at(16, 23, 10))).toEqual(at(17, 0, 0));
    expect(nextRun({ kind: "hours", every: 6 }, at(16, 18, 0))).toEqual(at(17, 0, 0));
  });
});

describe("a run missed while the app was closed", () => {
  it("is the last one due since the last run, or none", () => {
    const s = { kind: "daily" as const, time: "08:00" };
    expect(lastDue(s, at(14, 9, 0), at(16))).toEqual(at(16, 8, 0));
    expect(lastDue(s, at(16, 8, 30), at(16))).toBeNull();
    expect(lastDue({ kind: "hours", every: 4 }, at(16, 1, 0), at(16, 9, 0))).toEqual(at(16, 8, 0));
  });
});

describe("only real schedules", () => {
  it("checks every field", () => {
    expect(isSchedule({ kind: "daily", time: "08:00" })).toBe(true);
    expect(isSchedule({ kind: "daily", time: "24:00" })).toBe(false);
    expect(isSchedule({ kind: "weekly", day: 7, time: "08:00" })).toBe(false);
    expect(isSchedule({ kind: "monthly", date: 31, time: "08:00" })).toBe(false);
    expect(isSchedule({ kind: "hours", every: 5 })).toBe(false);
    expect(isSchedule({ kind: "hours", every: 2 })).toBe(true);
    expect(isSchedule(null)).toBe(false);
  });
});

describe("the words", () => {
  it("say when", () => {
    expect(describeSchedule({ kind: "weekdays", time: "08:00" })).toBe("Weekdays at 08:00");
    expect(describeSchedule({ kind: "weekly", day: 1, time: "09:00" })).toBe("Mondays at 09:00");
    expect(describeSchedule({ kind: "monthly", date: 1, time: "08:00" })).toBe("1st of the month at 08:00");
    expect(describeSchedule({ kind: "monthly", date: 22, time: "08:00" })).toBe("22nd of the month at 08:00");
    expect(describeSchedule({ kind: "hours", every: 2 })).toBe("Every 2 hours");
    expect(describeWhen(at(17, 8, 0), at(16))).toBe("tomorrow at 08:00");
    expect(describeWhen(at(16, 12, 0), at(16))).toBe("today at 12:00");
  });
});
