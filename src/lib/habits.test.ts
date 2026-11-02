import { describe, expect, it } from "vitest";
import { habitWeeks, habitWeekStreak, habitReminderDue } from "./habits";
import type { HabitCheck, HabitException } from "@/types";

const checks = (dates: string[]): HabitCheck[] => dates.map((check_date, index) => ({ id: String(index), habit_id: "h", check_date }));

describe("weekly habit attainment", () => {
  it("counts weeks from Monday and carries a streak through an unfinished current week", () => {
    const weeks = habitWeeks(checks(["2026-10-19", "2026-10-21", "2026-10-23", "2026-10-26", "2026-10-28", "2026-10-30", "2026-11-02"]), 3, "2026-11-02", 3);
    expect(weeks.map((week) => week.count)).toEqual([3, 3, 1]);
    expect(habitWeekStreak(weeks)).toBe(2);
  });
  it("reduces the weekly requirement for excused dates and keeps earlier weeks editable", () => {
    const exceptions: HabitException[] = [{ id: "e", habit_id: "h", exception_date: "2026-10-29", kind: "excused", created_at: "2026-10-29T00:00:00Z" }];
    const weeks = habitWeeks(checks(["2026-10-26", "2026-10-27"]), 3, "2026-11-02", 2, exceptions);
    expect(weeks[0]).toMatchObject({ count: 2, required: 2, met: true });
    expect(habitWeekStreak(weeks)).toBe(1);
  });
  it("only reminds after the chosen time on an unchecked, unexcused day", () => {
    const now = new Date(2026, 10, 2, 9, 30);
    expect(habitReminderDue("09:00", "2026-11-02", now, false, false)).toBe(true);
    expect(habitReminderDue("10:00", "2026-11-02", now, false, false)).toBe(false);
    expect(habitReminderDue("09:00", "2026-11-02", now, true, false)).toBe(false);
  });
});
