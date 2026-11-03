import { getDb } from "./client";
import { fetchKnowledgeDocuments } from "./knowledge";
import { knowledgeExcerpt, knowledgeLabel } from "@/lib/knowledge";
import type { KnowledgeKind } from "@/types";

export type LibrarySearchResult = {
  id: string; kind: "task" | KnowledgeKind | "inspiration"; title: string;
  excerpt: string; date: string; archived: boolean; nodeId?: string; label?: string;
};
function escapeLike(query: string): string { return query.replace(/[\\%_]/g, (match) => "\\" + match); }
export async function searchLibrary(query: string, perKind = 8): Promise<LibrarySearchResult[]> {
  const value = query.trim(); if (!value) return [];
  const db = await getDb(), pattern = "%" + escapeLike(value) + "%";
  const limit = Math.max(1, Math.min(20, perKind));
  const [tasks, inspirations, documents] = await Promise.all([
    db.select<{ id: string; title: string; description: string; updated_at: string; status: string }[]>(
      "SELECT id,title,description,updated_at,status FROM tasks WHERE deleted_at IS NULL AND (title LIKE $1 ESCAPE '\\' OR description LIKE $1 ESCAPE '\\' OR notes LIKE $1 ESCAPE '\\') ORDER BY updated_at DESC LIMIT $2", [pattern, limit]),
    db.select<{ id: string; content: string; created_at: string; status: string }[]>(
      "SELECT id,content,created_at,status FROM inspirations WHERE content LIKE $1 ESCAPE '\\' OR source_url LIKE $1 ESCAPE '\\' ORDER BY created_at DESC LIMIT $2", [pattern, limit]),
    fetchKnowledgeDocuments(db),
  ]);
  const counts = new Map<string, number>(), lower = value.toLocaleLowerCase();
  const matches = documents.filter((doc) => {
    if (!(doc.title + " " + doc.content + " " + doc.tags.join(" ") + " " + (doc.notebook_name ?? "")).toLocaleLowerCase().includes(lower)) return false;
    const count = counts.get(doc.subtype) ?? 0; counts.set(doc.subtype, count + 1); return count < limit;
  });
  return [
    ...tasks.map((row): LibrarySearchResult => ({ id: row.id, kind: "task", title: row.title, excerpt: row.description.slice(0, 90), date: row.updated_at, archived: row.status === "completed" })),
    ...matches.map((row): LibrarySearchResult => ({ id: row.id, kind: row.kind, label: knowledgeLabel[row.subtype], title: row.title, excerpt: knowledgeExcerpt(row.content, value), date: row.updated_at, archived: Boolean(row.archived), nodeId: row.nodes.find((node) => node.text.toLocaleLowerCase().includes(lower))?.id })),
    ...inspirations.map((row): LibrarySearchResult => ({ id: row.id, kind: "inspiration", title: row.content.slice(0, 50), excerpt: row.content.slice(0, 90), date: row.created_at, archived: row.status === "archived" })),
  ];
}
