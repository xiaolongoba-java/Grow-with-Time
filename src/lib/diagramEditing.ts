import type { FlowGraph, MindNode } from "@/types";
import { createId } from "./dates";
import { parseMindNode } from "./mindMap";
import { parseFlowGraph } from "./flowchart";

export class DiagramHistory<T> {
  private past: T[] = []; private future: T[] = []; private value: T | null = null;
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  reset(value: T) { this.value = value; this.past = []; this.future = []; }
  push(value: T) { if (JSON.stringify(value) === JSON.stringify(this.value)) return; if (this.value !== null) this.past = [...this.past.slice(-79), this.value]; this.value = value; this.future = []; }
  undo(): T | null { if (!this.past.length || this.value === null) return null; this.future.push(this.value); this.value = this.past.pop()!; return this.value; }
  redo(): T | null { if (!this.future.length || this.value === null) return null; this.past.push(this.value); this.value = this.future.pop()!; return this.value; }
}

/** Headings establish sections; list indentation establishes nested branches. Plain paragraphs become leaf nodes. */
export function outlineToMindMap(content: string, title: string): MindNode {
  const root: MindNode = { id: createId(), text: title.trim().slice(0, 160) || "中心主题", children: [] };
  const headings: { level: number; node: MindNode }[] = [];
  let lists: { indent: number; node: MindNode }[] = []; let fenced = false; let count = 1;
  for (const raw of content.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(raw)) { fenced = !fenced; continue; }
    if (fenced || !raw.trim() || /^\s*([-*_])\1{2,}\s*$/.test(raw)) continue;
    if (++count > 2000) throw new Error("大纲最多支持 2000 个主题");
    const heading = /^(#{1,6})\s+(.+)$/.exec(raw);
    const list = /^(\s*)(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s*)?(.+)$/.exec(raw);
    const text = (heading?.[2] ?? list?.[2] ?? raw.trim()).replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[*`~]/g, "").trim().slice(0, 160);
    if (!text) continue;
    if (heading?.[1] === "#" && !root.children.length && text === root.text) { lists = []; continue; }
    const node: MindNode = { id: createId(), text, children: [] };
    if (heading) {
      const level = heading[1].length; while (headings.length && headings.at(-1)!.level >= level) headings.pop();
      (headings.at(-1)?.node ?? root).children.push(node); headings.push({ level, node }); lists = [];
    } else if (list) {
      const indent = list[1].replace(/\t/g, "    ").length;
      while (lists.length && lists.at(-1)!.indent >= indent) lists.pop();
      (lists.at(-1)?.node ?? headings.at(-1)?.node ?? root).children.push(node); lists.push({ indent, node });
    } else { (headings.at(-1)?.node ?? root).children.push(node); lists = []; }
  }
  if (!root.children.length) throw new Error("请先写入标题、列表或正文，再生成导图");
  return parseMindNode(JSON.stringify(root));
}
export function copyMindBranches(root: MindNode, ids: string[]): MindNode[] {
  const selected = new Set(ids); const result: MindNode[] = [];
  const visit = (n: MindNode) => { if (selected.has(n.id)) result.push(n); else n.children.forEach(visit); }; visit(root); return result;
}
export function pasteMindBranches(root: MindNode, targetId: string, branches: MindNode[]): MindNode {
  const clone = (n: MindNode): MindNode => ({ ...n, id: createId(), children: n.children.map(clone) });
  const visit = (n: MindNode): MindNode => ({ ...n, children: n.id === targetId ? [...n.children, ...branches.map(clone)] : n.children.map(visit) });
  return parseMindNode(JSON.stringify(visit(root)));
}
export function copyFlowSelection(graph: FlowGraph, ids: string[]): FlowGraph {
  const selected = new Set(ids); return { nodes: graph.nodes.filter((n) => selected.has(n.id)), edges: graph.edges.filter((e) => selected.has(e.from) && selected.has(e.to)) };
}
export function pasteFlowSelection(graph: FlowGraph, copied: FlowGraph): { graph: FlowGraph; ids: string[] } {
  const ids = new Map(copied.nodes.map((n) => [n.id, createId()]));
  const nodes = copied.nodes.map((n) => ({ ...n, id: ids.get(n.id)!, x: Math.min(10000, n.x + 36), y: Math.min(10000, n.y + 36) }));
  const edges = copied.edges.map((e) => ({ ...e, id: createId(), from: ids.get(e.from)!, to: ids.get(e.to)! }));
  return { graph: parseFlowGraph(JSON.stringify({ ...graph, nodes: [...graph.nodes, ...nodes], edges: [...graph.edges, ...edges] })), ids: nodes.map((n) => n.id) };
}
