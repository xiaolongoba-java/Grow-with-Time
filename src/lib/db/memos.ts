import { deleteKnowledgeDocument, notifyKnowledgeChanged } from "./knowledge";
import type { Memo } from "@/types";
import { createId, nowIso } from "@/lib/dates";
import { sanitizeImportedMemoContent } from "@/lib/richText";
import { getDb, type DatabaseClient } from "./client";

/* Memos / 备忘录 */
function mapMemo(row: Memo): Memo {
  return {
    ...row,
    title: row.title ?? "",
    content: row.content ?? "",
    pinned: row.pinned ?? 0,
    archived: row.archived ?? 0,
    format: row.format === "richtext" ? "richtext" : "markdown",
    kind: row.kind === "note" ? "note" : "memo",
  };
}

export async function fetchMemos(options?: {
  archived?: boolean | "all";
  kind?: Memo["kind"];
}, client?: DatabaseClient): Promise<Memo[]> {
  const db = client ?? await getDb();
  const archived = options?.archived ?? false;
  const where =
    archived === "all" ? "" : `WHERE archived=${archived ? 1 : 0}`;
  const rows = await db.select<Memo[]>(
    `SELECT * FROM memos ${where} ORDER BY pinned DESC, updated_at DESC`,
  );
  const mapped = rows.map(mapMemo);
  return options?.kind ? mapped.filter((item) => item.kind === options.kind) : mapped;
}

export async function createMemo(
  content: string,
  title = "",
  format: Memo["format"] = "markdown",
  kind: Memo["kind"] = "memo",
): Promise<Memo> {
  const db = await getDb();
  const now = nowIso();
  const trimmed = sanitizeImportedMemoContent(content.trim(), format);
  const resolvedTitle =
    title.trim() ||
    trimmed.split(/\r?\n/).find((l) => l.trim())?.trim().slice(0, 40) ||
    "无标题备忘";
  const memo: Memo = {
    id: createId(),
    title: resolvedTitle,
    content: trimmed,
    pinned: 0,
    archived: 0,
    format,
    kind,
    created_at: now,
    updated_at: now,
  };
  await db.execute(
    "INSERT INTO memos (id, title, content, pinned, archived, format, created_at, updated_at, kind) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    [
      memo.id,
      memo.title,
      memo.content,
      memo.pinned,
      memo.archived,
      memo.format,
      memo.created_at,
      memo.updated_at,
      memo.kind,
    ],
  );
  notifyKnowledgeChanged();
  return memo;
}

export async function updateMemo(
  id: string,
  updates: {
    title?: string;
    content?: string;
    pinned?: number;
    archived?: number;
    format?: "markdown" | "richtext";
    kind?: Memo["kind"];
  },
): Promise<void> {
  const db = await getDb();
  const rows = await db.select<Memo[]>("SELECT * FROM memos WHERE id=$1", [id]);
  if (!rows[0]) return;
  const current = mapMemo(rows[0]);
  const next = {
    ...current,
    ...updates,
    updated_at: nowIso(),
  };
  next.content = sanitizeImportedMemoContent(next.content, next.format);
  if (updates.content !== undefined && updates.title === undefined) {
    const first = updates.content
      .split(/\r?\n/)
      .find((l) => l.trim())
      ?.trim()
      .slice(0, 40);
    if (first && (!current.title || current.title === "无标题备忘")) {
      next.title = first;
    }
  }
  await db.execute(
    "UPDATE memos SET title=$1, content=$2, pinned=$3, archived=$4, format=$5, updated_at=$6, kind=$7 WHERE id=$8",
    [next.title, next.content, next.pinned, next.archived, next.format, next.updated_at, next.kind, id],
  );
}

export async function deleteMemo(id: string): Promise<void> { await deleteKnowledgeDocument("memo", id); }

