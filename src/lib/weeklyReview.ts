import { addDays, startOfWeek } from "@/lib/dates";
import { localDateKey } from "@/lib/growth";
import type { Task } from "@/types";

export function weeklyReviewStats(tasks: Task[], today: string) {
  const start = startOfWeek(today);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const roots = tasks.filter((task) => !task.parent_id && !task.deleted_at);
  const inWeek = (date: string | null | undefined) => Boolean(date && date >= start && date <= today);
  const completedThisWeek = roots.filter((task) => task.completed_at && inWeek(localDateKey(new Date(task.completed_at))));
  const cohort = roots.filter((task) => {
    if (task.completed_at && localDateKey(new Date(task.completed_at)) < start) return false;
    return inWeek(task.plan_date) || inWeek(task.my_day_date) || inWeek(task.due_date) ||
      inWeek(localDateKey(new Date(task.created_at))) ||
      Boolean(task.completed_at && inWeek(localDateKey(new Date(task.completed_at))));
  });
  const created = days.map((date) => roots.filter((task) => localDateKey(new Date(task.created_at)) === date).length);
  const completed = days.map((date) => completedThisWeek.filter((task) => localDateKey(new Date(task.completed_at!)) === date).length);
  const delayed = completedThisWeek.filter((task) => task.due_date && localDateKey(new Date(task.completed_at!)) > task.due_date).length;
  const hours = Array.from({ length: 24 }, () => 0);
  for (const task of completedThisWeek) hours[new Date(task.completed_at!).getHours()] += 1;
  const peakHour = completedThisWeek.length ? hours.indexOf(Math.max(...hours)) : null;
  return {
    start, days, created, completed,
    completedCount: completedThisWeek.length,
    rate: cohort.length ? Math.round(cohort.filter((task) => task.completed_at && inWeek(localDateKey(new Date(task.completed_at)))).length / cohort.length * 100) : 0,
    delayRate: completedThisWeek.length ? Math.round(delayed / completedThisWeek.length * 100) : 0,
    peakHour,
    max: Math.max(1, ...created, ...completed),
  };
}
