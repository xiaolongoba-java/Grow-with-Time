import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import type { Task } from "@/types";
import { addDays } from "@/lib/dates";
import { taskTimeBlock } from "@/lib/planning";
import { parseIcsEvents, type CalendarEvent } from "@/lib/calendarEvents";

export async function fetchCalendarSubscription(url: string): Promise<CalendarEvent[]> {
  const parsed = new URL(url.trim());
  if (parsed.protocol !== "https:") throw new Error("日历订阅仅支持 HTTPS 链接");
  const response = await tauriFetch(parsed.toString(), { method: "GET" });
  if (!response.ok) throw new Error(`日历订阅获取失败：${response.status}`);
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > 5_000_000) throw new Error("日历文件超过 5 MB");
  const source = await response.text();
  if (source.length > 5_000_000) throw new Error("日历文件超过 5 MB");
  if (!source.includes("BEGIN:VCALENDAR")) throw new Error("链接返回的不是 .ics 日历");
  return parseIcsEvents(source);
}

function escapeIcs(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

function icsDate(date: string): string { return date.replace(/-/g, ""); }
function icsDateTime(date: string, time: string): string { return `${icsDate(date)}T${time.replace(":", "")}00`; }

export function buildTaskCalendarIcs(tasks: Task[], now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Grow with Time//Task Calendar//ZH", "CALSCALE:GREGORIAN"];
  for (const task of tasks) {
    if (task.deleted_at || task.parent_id || task.status === "cancelled") continue;
    const block = taskTimeBlock(task);
    if (block) {
      lines.push("BEGIN:VEVENT", `UID:task-${task.id}-plan@grow-with-time`, `DTSTAMP:${stamp}`,
        `DTSTART:${icsDateTime(block.date, block.start)}`, `DTEND:${icsDateTime(block.date, block.end)}`,
        `SUMMARY:${escapeIcs(task.title)}`, "END:VEVENT");
    }
    if (task.due_date) {
      lines.push("BEGIN:VEVENT", `UID:task-${task.id}-due@grow-with-time`, `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${icsDate(task.due_date)}`, `DTEND;VALUE=DATE:${icsDate(addDays(task.due_date, 1))}`,
        `SUMMARY:${escapeIcs(`截止 · ${task.title}`)}`, "END:VEVENT");
    }
  }
  lines.push("END:VCALENDAR", "");
  return lines.join("\r\n");
}
