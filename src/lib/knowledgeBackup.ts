import type { BackupPayload } from "@/types";
import { isKnowledgeDataUrl } from "./knowledge";

export function inspectKnowledgeBackup(payload: BackupPayload): string[] {
  const errors: string[] = [];
  for (const key of ["knowledgeNotebooks", "knowledgeMetadata", "knowledgeAssets", "knowledgeLinks"] as const) {
    if (payload[key] !== undefined && !Array.isArray(payload[key])) errors.push("思序资料库集合格式无效：" + key);
  }
  if (errors.length) return errors;
  const owners: Record<string, Set<string> | undefined> = {
    memo: Array.isArray(payload.memos) ? new Set(payload.memos.map((m) => m?.id)) : undefined,
    "mind-map": Array.isArray(payload.mindMaps) ? new Set(payload.mindMaps.map((m) => m?.id)) : undefined,
    flowchart: Array.isArray(payload.flowcharts) ? new Set(payload.flowcharts.map((m) => m?.id)) : undefined,
    project: Array.isArray(payload.projects) ? new Set(payload.projects.map((p)=>p?.id)) : undefined,
    task: Array.isArray(payload.tasks) ? new Set(payload.tasks.map((m) => m?.id)) : undefined,
  };
  const validOwner = (kind: string, id: string, task = false) => (task ? ["memo","mind-map","flowchart","task","project"] : ["memo","mind-map","flowchart"]).includes(kind) && typeof id === "string" && Boolean(id) && (!owners[kind] || owners[kind]!.has(id));
  const notebookIds = new Set<string>(), notebookNames = new Set<string>();
  for (const n of payload.knowledgeNotebooks ?? []) {
    if (!n || typeof n.id !== "string" || !n.id || typeof n.name !== "string" || !n.name.trim() || notebookIds.has(n.id) || notebookNames.has(n.name) || typeof n.created_at !== "string") { errors.push("思序笔记本记录无效或重复"); continue; }
    notebookIds.add(n.id); notebookNames.add(n.name);
  }
  const metadataKeys = new Set<string>();
  for (const m of payload.knowledgeMetadata ?? []) {
    if (!m || !validOwner(m.owner_kind, m.owner_id) || (m.notebook_id !== null && typeof m.notebook_id !== "string") || (m.notebook_id && payload.knowledgeNotebooks && !notebookIds.has(m.notebook_id))) { errors.push("思序分类引用无效"); continue; }
    const key = m.owner_kind + ":" + m.owner_id;
    if (metadataKeys.has(key)) errors.push("思序分类重复"); metadataKeys.add(key);
    try { const tags = JSON.parse(m.tags_json); if (!Array.isArray(tags) || tags.length > 12 || tags.some((x: unknown) => typeof x !== "string" || x.length > 30)) throw new Error(); } catch { errors.push("思序标签格式无效"); }
  }
  const assetIds = new Set<string>();
  for (const a of payload.knowledgeAssets ?? []) {
    if (!a || typeof a.id !== "string" || !a.id || assetIds.has(a.id) || !validOwner(a.owner_kind,a.owner_id) || typeof a.name !== "string" || !a.name || typeof a.created_at !== "string" || !isKnowledgeDataUrl(a.data_url,a.size) || !a.data_url.startsWith("data:" + a.mime + ";base64,")) { errors.push("思序附件无效、过大或引用丢失"); continue; }
    assetIds.add(a.id);
  }
  const linkIds = new Set<string>(), pairs = new Set<string>();
  for (const l of payload.knowledgeLinks ?? []) {
    if (!l || typeof l.id !== "string" || !l.id || linkIds.has(l.id) || !validOwner(l.source_kind,l.source_id,true) || !validOwner(l.target_kind,l.target_id,true) || typeof l.created_at !== "string") { errors.push("思序关联无效或引用丢失"); continue; }
    const pair = [l.source_kind,l.source_id,l.target_kind,l.target_id].join(":");
    if (pairs.has(pair) || (l.source_kind === l.target_kind && l.source_id === l.target_id)) errors.push("思序关联重复或指向自身");
    pairs.add(pair); linkIds.add(l.id);
  }
  return errors;
}
