import { addDays, startOfWeek } from "@/lib/dates";
import type { HabitCheck, HabitException } from "@/types";

export type HabitWeek = { start: string; end: string; count: number; required: number; excused: number; met: boolean };

export function habitWeeks(checks: HabitCheck[], target: number, today: string, length = 5, exceptions: HabitException[] = []): HabitWeek[] {
  const currentStart = startOfWeek(today);
  const dates = new Set(checks.map((check) => check.check_date));
  const excusedDates = new Set(exceptions.map((entry) => entry.exception_date));
  return Array.from({ length }, (_, index) => {
    const start = addDays(currentStart, -7 * (length - index - 1));
    const end = addDays(start, 6);
    const count = Array.from({ length: 7 }, (_, day) => addDays(start, day))
      .filter((date) => date <= today && dates.has(date)).length;
    const excused = Array.from({ length: 7 }, (_, day) => addDays(start, day))
      .filter((date) => date <= today && excusedDates.has(date)).length;
    const required = Math.max(0, target - excused);
    return { start, end, count, required, excused, met: count >= required };
  });
}

export function habitWeekStreak(weeks: HabitWeek[]): number {
  let index = weeks.length - 1;
  if (index >= 0 && !weeks[index].met) index -= 1;
  let streak = 0;
  while (index >= 0 && weeks[index].met) { streak += 1; index -= 1; }
  return streak;
}

export function habitReminderDue(reminderTime: string | null, today: string, now: Date, checked: boolean, excused: boolean): boolean {
  if (!reminderTime || checked || excused) return false;
  const [hour, minute] = reminderTime.split(":").map(Number);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) return false;
  const currentDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return currentDate === today && now.getHours() * 60 + now.getMinutes() >= hour * 60 + minute;
}
