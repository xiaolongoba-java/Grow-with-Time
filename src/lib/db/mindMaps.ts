import { deleteKnowledgeDocument, notifyKnowledgeChanged } from "./knowledge";
import type { MindMap, MindNode } from "@/types";
import { createId, nowIso } from "@/lib/dates";
import { getDb, type DatabaseClient } from "./client";

export async function fetchMindMaps(client?: DatabaseClient): Promise<MindMap[]> {
  const db = client ?? await getDb();
  return db.select<MindMap[]>("SELECT * FROM mind_maps ORDER BY pinned DESC, updated_at DESC");
}

export async function createMindMap(title = "中心主题", root?: MindNode): Promise<MindMap> {
  const db = await getDb();
  const now = nowIso();
  const map: MindMap = {
    id: createId(), title, root_json: JSON.stringify(root ?? { id: createId(), text: title, children: [] } satisfies MindNode),
    pinned: 0, created_at: now, updated_at: now,
  };
  await db.execute("INSERT INTO mind_maps(id,title,root_json,pinned,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6)",
    [map.id, map.title, map.root_json, map.pinned, map.created_at, map.updated_at]);
  notifyKnowledgeChanged();
  return map;
}

export async function updateMindMap(id: string, root: MindNode, pinned?: number): Promise<void> {
  const db = await getDb();
  await db.execute("UPDATE mind_maps SET title=$1,root_json=$2,pinned=COALESCE($3,pinned),updated_at=$4 WHERE id=$5",
    [root.text.trim() || "中心主题", JSON.stringify(root), pinned ?? null, nowIso(), id]);
}

export async function deleteMindMap(id: string): Promise<void> { await deleteKnowledgeDocument("mind-map", id); }
