import { deleteKnowledgeDocument, notifyKnowledgeChanged } from "./knowledge";
import type { Flowchart, FlowGraph } from "@/types";
import { createId, nowIso } from "@/lib/dates";
import { getDb, type DatabaseClient } from "./client";

export async function fetchFlowcharts(client?: DatabaseClient): Promise<Flowchart[]> {
  const db = client ?? await getDb();
  return db.select<Flowchart[]>("SELECT * FROM flowcharts ORDER BY updated_at DESC");
}
export async function createFlowchart(initial?: FlowGraph, title = "新流程图"): Promise<Flowchart> {
  const db = await getDb(); const now = nowIso();
  const graph: FlowGraph = initial ?? { nodes: [{ id: createId(), kind: "start", label: "开始", x: 100, y: 90 }], edges: [] };
  const item: Flowchart = { id: createId(), title, graph_json: JSON.stringify(graph), created_at: now, updated_at: now };
  await db.execute("INSERT INTO flowcharts(id,title,graph_json,created_at,updated_at) VALUES($1,$2,$3,$4,$5)", [item.id,item.title,item.graph_json,item.created_at,item.updated_at]);
  notifyKnowledgeChanged();
  return item;
}
export async function updateFlowchart(id: string, title: string, graph: FlowGraph): Promise<void> {
  const db = await getDb();
  await db.execute("UPDATE flowcharts SET title=$1,graph_json=$2,updated_at=$3 WHERE id=$4", [title.trim() || "未命名流程图",JSON.stringify(graph),nowIso(),id]);
}
export async function deleteFlowchart(id: string): Promise<void> { await deleteKnowledgeDocument("flowchart", id); }
