import type { Task } from "@/types";
import { addDays, startOfWeek, todayDateString, toDateString } from "@/lib/dates";
import { isActiveTask } from "@/lib/tasks";

export type TaskExportPeriod = "week" | "month" | "quarter";
export type TaskExportBasis = "completed" | "planned";

export type TaskExportRange = {
  period: TaskExportPeriod;
  start: string;
  end: string;
  label: string;
};

function pad(value: number) {
  return String(value).padStart(2, "0");
}

export function taskExportRange(
  period: TaskExportPeriod,
  anchor = todayDateString(),
): TaskExportRange {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(anchor) || toDateString(new Date(`${anchor}T00:00:00`)) !== anchor) {
    throw new Error("请选择有效日期");
  }
  const [year, month] = anchor.split("-").map(Number);
  if (period === "week") {
    const start = startOfWeek(anchor);
    const end = addDays(start, 6);
    return { period, start, end, label: `${start} ～ ${end}` };
  }
  if (period === "month") {
    const start = `${year}-${pad(month)}-01`;
    const last = new Date(year, month, 0).getDate();
    const end = `${year}-${pad(month)}-${pad(last)}`;
    return { period, start, end, label: `${year}年${month}月` };
  }
  const quarter = Math.floor((month - 1) / 3);
  const startMonth = quarter * 3 + 1;
  const endMonth = startMonth + 2;
  const start = `${year}-${pad(startMonth)}-01`;
  const last = new Date(year, endMonth, 0).getDate();
  const end = `${year}-${pad(endMonth)}-${pad(last)}`;
  return {
    period,
    start,
    end,
    label: `${year}年Q${quarter + 1}`,
  };
}

export function tasksInExportRange(tasks: Task[], range: TaskExportRange, basis: TaskExportBasis = "completed"): Task[] {
  return tasks.filter((task) => {
    if (task.parent_id || task.deleted_at) return false;
    const dates = basis === "completed"
      ? task.status === "completed" && task.completed_at ? [toDateString(new Date(task.completed_at))] : []
      : [task.due_date, task.my_day_date, task.plan_date];
    return dates.some((date) => Boolean(date && date >= range.start && date <= range.end));
  });
}

function csvCell(value: string | number | null | undefined) {
  return JSON.stringify(value == null ? "" : String(value));
}

export function buildTaskExportCsv(
  tasks: Task[],
  range: TaskExportRange,
  tagMap: Record<string, string[]> = {},
  tags: { id: string; name: string }[] = [],
  basis: TaskExportBasis = "completed",
): string {
  const tagName = (id: string) => tags.find((tag) => tag.id === id)?.name ?? id;
  const header = [
    "id",
    "title",
    "status",
    "priority",
    "due_date",
    "due_time",
    "end_time",
    "plan_date",
    "plan_start",
    "plan_end",
    "my_day_date",
    "completed_at",
    "tags",
    "description",
  ].join(",");
  const selected = tasksInExportRange(tasks, range, basis);
  const rows = selected.map((task) =>
    [
      csvCell(task.id),
      csvCell(task.title),
      csvCell(task.status),
      csvCell(task.priority),
      csvCell(task.due_date),
      csvCell(task.due_time),
      csvCell(task.end_time),
      csvCell(task.plan_date),
      csvCell(task.plan_start),
      csvCell(task.plan_end),
      csvCell(task.my_day_date),
      csvCell(task.completed_at),
      csvCell((tagMap[task.id] ?? []).map(tagName).join("|")),
      csvCell(task.description),
    ].join(","),
  );
  return [`# ${range.label}`, `# 口径：${basis === "completed" ? "完成时间" : "截止、今日计划或时间块日期"}`, `# 共 ${selected.length} 项；未完成 ${selected.filter(isActiveTask).length} 项`, header, ...rows].join("\n");
}

export function defaultTaskExportName(range: TaskExportRange, basis: TaskExportBasis = "completed") {
  return `grow-with-time-tasks-${range.period}-${range.start}-${basis}.csv`;
}
