import type { KnowledgeAsset, KnowledgeKind, KnowledgeLink, KnowledgeMetadata, KnowledgeNotebook, KnowledgeTargetKind } from "@/types";
import { createId, nowIso } from "@/lib/dates";
import { KNOWLEDGE_CHANGED, MAX_KNOWLEDGE_FILE, SAFE_IMAGE_MIMES, knowledgeNodes, normalizeKnowledgeTags, readKnowledgeTags } from "@/lib/knowledge";
import { getDb, withAtomicTransaction, type DatabaseClient } from "./client";

export function notifyKnowledgeChanged() { if (typeof window !== "undefined") window.dispatchEvent(new Event(KNOWLEDGE_CHANGED)); }
const ownerTables = { memo: "memos", "mind-map": "mind_maps", flowchart: "flowcharts", task: "tasks", project: "projects" };
export async function requireKnowledgeOwner(db: DatabaseClient, kind: KnowledgeTargetKind, id: string) {
  const rows = await db.select<{ id: string }[]>("SELECT id FROM " + ownerTables[kind] + " WHERE id=$1", [id]);
  if (!rows.length) throw new Error("内容已不存在，请重新打开后再试");
}
export type KnowledgeDocument = { id: string; kind: KnowledgeKind; subtype: "note" | KnowledgeKind; title: string; content: string; updated_at: string; archived: number; notebook_id: string | null; notebook_name: string | null; tags_json: string; tags: string[]; nodes: { id: string; text: string }[] };
export async function fetchKnowledgeDocuments(client?: DatabaseClient): Promise<KnowledgeDocument[]> {
  const db = client ?? await getDb();
  const rows = await db.select<KnowledgeDocument[]>(`SELECT d.*,m.notebook_id,m.tags_json,n.name AS notebook_name FROM (
    SELECT id,'memo' AS kind,kind AS subtype,title,content,updated_at,archived FROM memos
    UNION ALL SELECT id,'mind-map','mind-map',title,root_json,updated_at,0 FROM mind_maps
    UNION ALL SELECT id,'flowchart','flowchart',title,graph_json,updated_at,0 FROM flowcharts
  ) d LEFT JOIN knowledge_metadata m ON m.owner_id=d.id AND m.owner_kind=d.kind
  LEFT JOIN knowledge_notebooks n ON n.id=m.notebook_id ORDER BY d.updated_at DESC`);
  return rows.map((row) => { const nodes = knowledgeNodes(row.kind, row.content); return { ...row, tags: readKnowledgeTags(row.tags_json), nodes, content: row.kind === "memo" ? row.content.replace(/<[^>]+>/g, " ") : nodes.map((node) => node.text).join(" · ") }; });
}
export async function fetchKnowledgeNotebooks(client?: DatabaseClient) { return (client ?? await getDb()).select<KnowledgeNotebook[]>("SELECT * FROM knowledge_notebooks ORDER BY name COLLATE NOCASE"); }
export async function saveKnowledgeNotebook(name: string, id?: string) {
  const value = name.trim().slice(0, 50); if (!value) throw new Error("请填写笔记本名称");
  const db = await getDb(); const key = id ?? createId();
  if (id) await db.execute("UPDATE knowledge_notebooks SET name=$1 WHERE id=$2", [value, id]);
  else await db.execute("INSERT INTO knowledge_notebooks(id,name,created_at) VALUES($1,$2,$3)", [key, value, nowIso()]);
  notifyKnowledgeChanged(); return key;
}
export async function removeKnowledgeNotebook(id: string) {
  await withAtomicTransaction(async (db) => {
    await db.execute("UPDATE knowledge_metadata SET notebook_id=NULL WHERE notebook_id=$1", [id]);
    await db.execute("DELETE FROM knowledge_notebooks WHERE id=$1", [id]);
  }); notifyKnowledgeChanged();
}
export async function fetchKnowledgeMetadata(kind: KnowledgeKind, id: string): Promise<KnowledgeMetadata | null> {
  const rows = await (await getDb()).select<KnowledgeMetadata[]>("SELECT * FROM knowledge_metadata WHERE owner_kind=$1 AND owner_id=$2", [kind, id]); return rows[0] ?? null;
}
export async function saveKnowledgeMetadata(kind: KnowledgeKind, id: string, notebook: string | null, tags: string | string[]) {
  await withAtomicTransaction(async (db) => {
    await requireKnowledgeOwner(db, kind, id);
    if (notebook && !(await db.select<{ id: string }[]>("SELECT id FROM knowledge_notebooks WHERE id=$1", [notebook])).length) throw new Error("笔记本已被移除，请重新选择");
    await db.execute(`INSERT INTO knowledge_metadata(owner_kind,owner_id,notebook_id,tags_json) VALUES($1,$2,$3,$4)
    ON CONFLICT(owner_kind,owner_id) DO UPDATE SET notebook_id=excluded.notebook_id,tags_json=excluded.tags_json`, [kind, id, notebook || null, JSON.stringify(normalizeKnowledgeTags(tags))]);
  });
  notifyKnowledgeChanged();
}
export async function fetchKnowledgeAssets(kind: KnowledgeKind, id: string) { return (await getDb()).select<KnowledgeAsset[]>("SELECT * FROM knowledge_assets WHERE owner_kind=$1 AND owner_id=$2 ORDER BY created_at", [kind, id]); }
export async function addKnowledgeAssets(kind: KnowledgeKind, id: string, files: File[]) {
  if (files.length > 20) throw new Error("每次最多添加 20 个附件");
  const assets: KnowledgeAsset[] = [];
  for (const file of files) {
    if (file.size > MAX_KNOWLEDGE_FILE) throw new Error("单个附件不能超过 10 MB");
    const mime = SAFE_IMAGE_MIMES.has(file.type) || ["application/pdf", "text/plain"].includes(file.type) ? file.type : "application/octet-stream";
    const data = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onerror = () => reject(new Error("读取附件失败")); reader.onload = () => resolve(String(reader.result).split(",")[1]); reader.readAsDataURL(file); });
    assets.push({ id: createId(), owner_kind: kind, owner_id: id, name: file.name || "截图.png", mime, size: file.size, data_url: "data:" + mime + ";base64," + data, created_at: nowIso() });
  }
  await withAtomicTransaction(async (db) => { await requireKnowledgeOwner(db, kind, id); for (const a of assets) await db.execute("INSERT INTO knowledge_assets(id,owner_kind,owner_id,name,mime,size,data_url,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)", [a.id,a.owner_kind,a.owner_id,a.name,a.mime,a.size,a.data_url,a.created_at]); });
  notifyKnowledgeChanged(); return assets;
}
export async function removeKnowledgeAsset(id: string) {
  await withAtomicTransaction(async(db)=>{
    const [asset]=await db.select<KnowledgeAsset[]>("SELECT * FROM knowledge_assets WHERE id=$1",[id]);
    if(asset?.owner_kind==="memo"){const [memo]=await db.select<{content:string}[]>("SELECT content FROM memos WHERE id=$1",[asset.owner_id]);if(memo && (memo.content.includes("sixu-asset:"+id)||memo.content.includes('data-asset-id="'+id+'"')))throw new Error("正文仍在使用这张图片，请先从正文移除并保存，再删除附件");}
    await db.execute("DELETE FROM knowledge_assets WHERE id=$1",[id]);
  }); notifyKnowledgeChanged();
}
export async function fetchKnowledgeLinks(kind: KnowledgeTargetKind, id: string) { return (await getDb()).select<KnowledgeLink[]>("SELECT * FROM knowledge_links WHERE (source_kind=$1 AND source_id=$2) OR (target_kind=$1 AND target_id=$2) ORDER BY created_at", [kind, id]); }
export async function addKnowledgeLink(sourceKind: KnowledgeTargetKind, sourceId: string, targetKind: KnowledgeTargetKind, targetId: string) {
  if (sourceKind === targetKind && sourceId === targetId) return;
  await withAtomicTransaction(async (db) => {
    await requireKnowledgeOwner(db, sourceKind, sourceId); await requireKnowledgeOwner(db, targetKind, targetId);
    await db.execute("INSERT OR IGNORE INTO knowledge_links(id,source_kind,source_id,target_kind,target_id,created_at) SELECT $1,$2,$3,$4,$5,$6 WHERE NOT EXISTS (SELECT 1 FROM knowledge_links WHERE source_kind=$4 AND source_id=$5 AND target_kind=$2 AND target_id=$3)", [createId(),sourceKind,sourceId,targetKind,targetId,nowIso()]);
  }); notifyKnowledgeChanged();
}
export async function removeKnowledgeLink(id: string) { await (await getDb()).execute("DELETE FROM knowledge_links WHERE id=$1", [id]); notifyKnowledgeChanged(); }

export async function deleteKnowledgeDocument(kind: KnowledgeKind, id: string) {
  const table = { memo: "memos", "mind-map": "mind_maps", flowchart: "flowcharts" }[kind];
  await withAtomicTransaction(async (db) => {
    await db.execute("DELETE FROM knowledge_metadata WHERE owner_kind=$1 AND owner_id=$2", [kind,id]);
    await db.execute("DELETE FROM knowledge_assets WHERE owner_kind=$1 AND owner_id=$2", [kind,id]);
    await db.execute("DELETE FROM knowledge_links WHERE (source_kind=$1 AND source_id=$2) OR (target_kind=$1 AND target_id=$2)", [kind,id]);
    await db.execute("DELETE FROM " + table + " WHERE id=$1", [id]);
  }); notifyKnowledgeChanged();
}
