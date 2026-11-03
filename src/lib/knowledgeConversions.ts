import { notifyKnowledgeChanged, requireKnowledgeOwner } from "./db/knowledge";
import { withAtomicTransaction } from "./db/client";
import { createId, nowIso } from "./dates";
import type { KnowledgeMetadata, MindMap, MindNode } from "@/types";
import { outlineToMindMap } from "./diagramEditing";
import { mindOutline } from "./mindMap";

export async function noteToMindMap(id: string, title: string, content: string) {
  const root = outlineToMindMap(content, title);
  const now = nowIso();
  const map: MindMap = { id: createId(), title: root.text, root_json: JSON.stringify(root), pinned: 0, created_at: now, updated_at: now };
  await withAtomicTransaction(async (db) => {
    await requireKnowledgeOwner(db, "memo", id);
    await db.execute("INSERT INTO mind_maps(id,title,root_json,pinned,created_at,updated_at) VALUES($1,$2,$3,0,$4,$4)", [map.id,map.title,map.root_json,now]);
    await db.execute("INSERT INTO knowledge_links(id,source_kind,source_id,target_kind,target_id,created_at) VALUES($1,'memo',$2,'mind-map',$3,$4)", [createId(),id,map.id,now]);
    const [meta] = await db.select<KnowledgeMetadata[]>("SELECT * FROM knowledge_metadata WHERE owner_kind='memo' AND owner_id=$1", [id]);
    if (meta) await db.execute("INSERT INTO knowledge_metadata(owner_kind,owner_id,notebook_id,tags_json) VALUES('mind-map',$1,$2,$3)", [map.id,meta.notebook_id,meta.tags_json]);
  });
  notifyKnowledgeChanged();
  return map;
}

export async function mindMapToNote(id: string, root: MindNode) {
  const noteId = createId(), now = nowIso();
  await withAtomicTransaction(async (db) => {
    await requireKnowledgeOwner(db, "mind-map", id);
    await db.execute("INSERT INTO memos(id,title,content,format,kind,pinned,archived,created_at,updated_at) VALUES($1,$2,$3,'markdown','note',0,0,$4,$4)", [noteId,root.text,mindOutline(root),now]);
    await db.execute("INSERT INTO knowledge_links(id,source_kind,source_id,target_kind,target_id,created_at) VALUES($1,'mind-map',$2,'memo',$3,$4)", [createId(),id,noteId,now]);
    const [meta] = await db.select<KnowledgeMetadata[]>("SELECT * FROM knowledge_metadata WHERE owner_kind='mind-map' AND owner_id=$1", [id]);
    if (meta) await db.execute("INSERT INTO knowledge_metadata(owner_kind,owner_id,notebook_id,tags_json) VALUES('memo',$1,$2,$3)", [noteId,meta.notebook_id,meta.tags_json]);
  });
  notifyKnowledgeChanged(); return noteId;
}
