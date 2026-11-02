import { getDb } from "./client";

export type LibrarySearchResult = {
  id: string;
  kind: "task" | "memo" | "inspiration";
  title: string;
  excerpt: string;
  date: string;
  archived: boolean;
};

function escapeLike(query: string): string { return query.replace(/[\\%_]/g, "\\$&"); }

export async function searchLibrary(query: string, perKind = 8): Promise<LibrarySearchResult[]> {
  const value = query.trim();
  if (!value) return [];
  const db = await getDb();
  const pattern = `%${escapeLike(value)}%`;
  const limit = Math.max(1, Math.min(20, perKind));
  const [tasks, memos, inspirations] = await Promise.all([
    db.select<{ id: string; title: string; description: string; updated_at: string; status: string }[]>(
      `SELECT id,title,description,updated_at,status FROM tasks
       WHERE deleted_at IS NULL AND (title LIKE $1 ESCAPE '\\' OR description LIKE $1 ESCAPE '\\' OR notes LIKE $1 ESCAPE '\\')
       ORDER BY updated_at DESC LIMIT $2`, [pattern, limit]),
    db.select<{ id: string; title: string; content: string; updated_at: string; archived: number }[]>(
      `SELECT id,title,content,updated_at,archived FROM memos
       WHERE title LIKE $1 ESCAPE '\\' OR content LIKE $1 ESCAPE '\\'
       ORDER BY updated_at DESC LIMIT $2`, [pattern, limit]),
    db.select<{ id: string; content: string; created_at: string; status: string }[]>(
      `SELECT id,content,created_at,status FROM inspirations
       WHERE content LIKE $1 ESCAPE '\\' OR source_url LIKE $1 ESCAPE '\\'
       ORDER BY created_at DESC LIMIT $2`, [pattern, limit]),
  ]);
  return [
    ...tasks.map((row): LibrarySearchResult => ({ id: row.id, kind: "task", title: row.title, excerpt: row.description.slice(0, 90), date: row.updated_at, archived: row.status === "completed" })),
    ...memos.map((row): LibrarySearchResult => ({ id: row.id, kind: "memo", title: row.title || "无标题备忘", excerpt: row.content.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 90), date: row.updated_at, archived: Boolean(row.archived) })),
    ...inspirations.map((row): LibrarySearchResult => ({ id: row.id, kind: "inspiration", title: row.content.slice(0, 50), excerpt: row.content.slice(0, 90), date: row.created_at, archived: row.status === "archived" })),
  ];
}
