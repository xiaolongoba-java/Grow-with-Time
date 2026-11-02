import type { Task } from "@/types";
import { localDateKey } from "@/lib/growth";

export function parseMomentTags(value: string): string[] {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed.filter((tag): tag is string => typeof tag === "string") : [];
  } catch {
    return [];
  }
}

export function extractMomentTags(content: string): string[] {
  return [...new Set([...content.matchAll(/#([^\s#]+)/g)].map((match) => match[1]))];
}

export function normalizeCollectionName(name: string): string {
  return name.trim().replace(/\s+/g, " ").slice(0, 24);
}

export function extractCollectionMention(content: string): string | null {
  const matches = [...content.matchAll(/(?:^|[\s])@([^\s@#]+)/g)];
  const last = matches.at(-1)?.[1];
  return last ? normalizeCollectionName(last) || null : null;
}

export function stripInspirationMarkup(content: string): string {
  return content
    .replace(/#[^\s#]+/g, "")
    .replace(/(^|\s)@[^\s@#]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildDailyMomentSummary(tasks: Task[], date: string): string {
  const completed = tasks.filter(
    (task) => !task.parent_id && task.completed_at && localDateKey(new Date(task.completed_at)) === date,
  );
  const minutes = completed.reduce(
    (sum, task) => sum + (task.actual_minutes || task.estimated_minutes || 0),
    0,
  );
  return `今天完成 ${completed.length} 项任务${minutes ? `，投入约 ${minutes} 分钟` : ""}。`;
}

export function daysUntilMoment(iso: string, now = Date.now()): number {
  return Math.max(0, Math.ceil((new Date(iso).getTime() - now) / 86400000));
}
