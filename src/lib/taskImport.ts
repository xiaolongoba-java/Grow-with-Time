import type { Task, TaskDraft, TaskPriority } from "@/types";
import { withAtomicTransaction } from "@/lib/db/client";
import { createTaskWithinTransaction, recordTaskEvent } from "@/lib/db/tasks";

export type CsvTaskField = "title" | "description" | "due_date" | "plan_date" | "priority" | "status";
export type CsvTaskMapping = Record<CsvTaskField, number>;
export type TaskImportCandidate = { draft: TaskDraft; completed: boolean; row: number };
export type TaskImportPreview = { candidates: TaskImportCandidate[]; duplicates: number; invalid: string[] };

export function parseCsvTable(source: string): string[][] {
  const input = source.replace(/^\uFEFF/, "");
  const first = input.split(/\r?\n/).find((line) => line.trim() && !line.startsWith("#")) ?? "";
  const delimiter = [",", "\t", ";"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (char === '"') {
      if (quoted && input[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (char === delimiter && !quoted) { row.push(cell); cell = ""; }
    else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && input[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((value) => value.trim()) && !row[0]?.startsWith("#")) rows.push(row);
      row = [];
    } else cell += char;
  }
  row.push(cell);
  if (row.some((value) => value.trim()) && !row[0]?.startsWith("#")) rows.push(row);
  return rows;
}

const ALIASES: Record<CsvTaskField, string[]> = {
  title: ["title", "task", "task name", "content", "name", "任务", "标题", "任务名称"],
  description: ["description", "notes", "note", "备注", "描述"],
  due_date: ["due_date", "due date", "due", "deadline", "截止日期", "到期日期"],
  plan_date: ["plan_date", "start date", "scheduled date", "计划日期", "开始日期"],
  priority: ["priority", "优先级"],
  status: ["status", "completed", "完成状态", "状态"],
};

export function guessTaskCsvMapping(headers: string[]): CsvTaskMapping {
  return Object.fromEntries((Object.keys(ALIASES) as CsvTaskField[]).map((field) => [field,
    headers.findIndex((header) => ALIASES[field].includes(header.trim().toLowerCase()))])) as CsvTaskMapping;
}

function importDate(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|[T ])/.exec(value);
  if (!match) throw new Error(`日期格式无效：${value}`);
  const y = Number(match[1]), m = Number(match[2]), d = Number(match[3]);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() + 1 !== m || date.getUTCDate() !== d) throw new Error(`日期无效：${value}`);
  return `${match[1]}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function importPriority(raw: string): TaskPriority {
  const value = raw.trim().toLowerCase();
  if (["1", "p1", "urgent", "紧急"].includes(value)) return 1;
  if (["2", "p2", "high", "高"].includes(value)) return 2;
  if (["4", "p4", "low", "低"].includes(value)) return 4;
  return 3;
}

function key(title: string, dueDate: string | null): string { return `${title.trim().toLocaleLowerCase()}\u0000${dueDate ?? ""}`; }

export function prepareTaskImport(table: string[][], mapping: CsvTaskMapping,
  existing: Pick<Task, "title" | "due_date">[], duplicateMode: "skip" | "keep" = "skip"): TaskImportPreview {
  const candidates: TaskImportCandidate[] = [], invalid: string[] = [];
  const seen = new Set(existing.map((task) => key(task.title, task.due_date)));
  let duplicates = 0;
  for (let index = 1; index < table.length; index++) {
    const row = table[index];
    const get = (field: CsvTaskField) => mapping[field] >= 0 ? row[mapping[field]]?.trim() ?? "" : "";
    const title = get("title");
    if (!title) { invalid.push(`第 ${index + 1} 行缺少标题`); continue; }
    if (title.length > 200) { invalid.push(`第 ${index + 1} 行标题超过 200 字`); continue; }
    try {
      const dueDate = importDate(get("due_date"));
      const planDate = importDate(get("plan_date"));
      const signature = key(title, dueDate);
      if (duplicateMode === "skip" && seen.has(signature)) { duplicates++; continue; }
      seen.add(signature);
      const completed = /^(completed|done|true|1|已完成|完成)$/i.test(get("status"));
      candidates.push({ row: index + 1, completed,
        draft: { title, description: get("description"), due_date: dueDate, plan_date: planDate, priority: importPriority(get("priority")) } });
    } catch (error) { invalid.push(`第 ${index + 1} 行：${error instanceof Error ? error.message : String(error)}`); }
  }
  return { candidates, duplicates, invalid };
}

export async function importTaskCsv(table: string[][], mapping: CsvTaskMapping, duplicateMode: "skip" | "keep"): Promise<TaskImportPreview> {
  if (table.length > 2001) throw new Error("单次最多导入 2000 条任务");
  if (mapping.title < 0) throw new Error("请先映射任务标题列");
  return withAtomicTransaction(async (db) => {
    const existing = await db.select<Pick<Task, "title" | "due_date">[]>("SELECT title,due_date FROM tasks WHERE deleted_at IS NULL");
    const preview = prepareTaskImport(table, mapping, existing, duplicateMode);
    if (preview.invalid.length) throw new Error(`存在 ${preview.invalid.length} 行无效数据，请修正后重试`);
    for (const candidate of preview.candidates) {
      const task = await createTaskWithinTransaction(candidate.draft, db);
      if (candidate.completed) {
        const stamp = new Date().toISOString();
        await db.execute("UPDATE tasks SET status='completed',completed_at=$1,updated_at=$1 WHERE id=$2", [stamp, task.id]);
        await recordTaskEvent(task.id, "completed", { status: "pending" }, { status: "completed" }, "CSV 导入", db);
      }
    }
    return preview;
  });
}
