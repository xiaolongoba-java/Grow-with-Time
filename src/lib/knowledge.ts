import type { KnowledgeKind } from "@/types";

export const KNOWLEDGE_CHANGED = "sixu:changed";
export const KNOWLEDGE_OPEN = "sixu:open-library";
export const knowledgeLabel = { note: "笔记", memo: "备忘录", "mind-map": "思维导图", flowchart: "流程图", task: "任务", project: "项目" };
export const MAX_KNOWLEDGE_FILE = 10 * 1024 * 1024;
export const SAFE_IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
export function normalizeKnowledgeTags(value: string | string[]): string[] {
  const tags = Array.isArray(value) ? value : value.split(/[,，\s]+/);
  return [...new Set(tags.map((tag) => tag.trim().replace(/^#+/, "").slice(0, 30)).filter(Boolean))].slice(0, 12);
}
export function readKnowledgeTags(value: string | null | undefined): string[] {
  try { const tags: unknown = JSON.parse(value ?? "[]"); return Array.isArray(tags) ? normalizeKnowledgeTags(tags.filter((x): x is string => typeof x === "string")) : []; } catch { return []; }
}
export function knowledgeNodes(kind: KnowledgeKind, content: string): { id: string; text: string }[] {
  if (kind === "memo") return [];
  try {
    const parsed = JSON.parse(content);
    if (kind === "flowchart") return (Array.isArray(parsed.nodes) ? parsed.nodes : []).filter((n: { id: unknown; label: unknown }) => typeof n.id === "string" && typeof n.label === "string").map((n: { id: string; label: string }) => ({ id: n.id, text: n.label }));
    const nodes: { id: string; text: string }[] = [];
    const visit = (node: { id?: unknown; text?: unknown; children?: unknown }, depth: number) => {
      if (!node || depth > 100 || nodes.length >= 5000) return;
      if (typeof node.id === "string" && typeof node.text === "string") nodes.push({ id: node.id, text: node.text });
      if (Array.isArray(node.children)) node.children.forEach((child) => visit(child, depth + 1));
    };
    visit(parsed, 0); return nodes;
  } catch { return []; }
}
export function knowledgeExcerpt(text: string, query = ""): string {
  const plain = text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  const index = plain.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
  const start = Math.max(0, index - 24);
  return (start ? "…" : "") + plain.slice(start, start + 120);
}
export function isKnowledgeDataUrl(value: unknown, size: unknown): boolean {
  if (typeof value !== "string" || typeof size !== "number" || !Number.isInteger(size) || size < 0 || size > MAX_KNOWLEDGE_FILE) return false;
  const match = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]*={0,2})$/i.exec(value);
  if (!match || ![...SAFE_IMAGE_MIMES, "application/pdf", "text/plain", "application/octet-stream"].includes(match[1])) return false;
  const bytes = match[2].length * 3 / 4 - (match[2].endsWith("==") ? 2 : match[2].endsWith("=") ? 1 : 0);
  return match[2].length % 4 === 0 && bytes === size;
}
