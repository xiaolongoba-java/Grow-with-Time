import { DIAGRAM_THEMES, flowConnector } from "./diagramLayout";
import type { FlowGraph, FlowNode, FlowNodeKind } from "@/types";
import { blendColor } from "./mindAppearance";

const kinds: FlowNodeKind[] = ["start", "process", "decision", "end"];
export function parseFlowGraph(raw: string): FlowGraph {
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object") throw new Error("流程图格式无效");
  const graph = value as Record<string, unknown>;
  if (!Array.isArray(graph.nodes) || !Array.isArray(graph.edges) || graph.nodes.length > 200 || graph.edges.length > 500) throw new Error("流程图过大或格式无效");
  if (graph.theme !== undefined && (typeof graph.theme !== "string" || !Object.prototype.hasOwnProperty.call(DIAGRAM_THEMES, graph.theme))) throw new Error("流程图主题无效");
  const ids = new Set<string>();
  for (const node of graph.nodes) {
    if (!node || typeof node.id !== "string" || !node.id || ids.has(node.id) || !kinds.includes(node.kind) || typeof node.label !== "string" || !Number.isFinite(node.x) || !Number.isFinite(node.y) || Math.abs(node.x) > 10000 || Math.abs(node.y) > 10000) throw new Error("流程图节点无效");
    if (node.color !== undefined && (typeof node.color !== "string" || !/^#[0-9a-f]{6}$/i.test(node.color))) throw new Error("节点颜色无效");
    ids.add(node.id);
  }
  const edgeIds = new Set<string>();
  for (const edge of graph.edges) {
    if (!edge || typeof edge.id !== "string" || !edge.id || edgeIds.has(edge.id) || !ids.has(edge.from) || !ids.has(edge.to) || edge.from === edge.to || (edge.label !== undefined && (typeof edge.label !== "string" || edge.label.length > 80))) throw new Error("流程图连接线无效");
    if ((edge.route !== undefined && !["curve","orthogonal","straight"].includes(edge.route)) || (edge.direction !== undefined && !["auto","vertical","horizontal"].includes(edge.direction))) throw new Error("连线样式无效");
    edgeIds.add(edge.id);
  }
  return graph as unknown as FlowGraph;
}

const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
export function flowNodeVisual(graph:FlowGraph,node:FlowNode) {
  const theme=DIAGRAM_THEMES[graph.theme??"sky"];
  const stroke=node.color??(node.kind==="process"?theme.accent:theme.palette[node.kind==="start"?1:node.kind==="end"?2:4]);
  return {stroke,fill:node.kind==="process"&&!node.color?theme.surface:blendColor(stroke,theme.surface,.15),text:theme.text};
}
export function flowchartSvg(graph: FlowGraph): string {
  const theme = DIAGRAM_THEMES[graph.theme ?? "sky"];
  const maxX = Math.max(560, ...graph.nodes.map((node) => node.x + 280));
  const maxY = Math.max(500, ...graph.nodes.map((node) => node.y + 180));
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const edges = graph.edges.map((edge) => { const from=byId.get(edge.from)!, to=byId.get(edge.to)!, link=flowConnector(from,to,edge); return `<path d="${link.d}" fill="none" stroke="${theme.accent}" stroke-width="2" marker-end="url(#arrow)"/>${edge.label ? `<text x="${link.labelX}" y="${link.labelY}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="${theme.text}" stroke="${theme.paper}" stroke-width="5" paint-order="stroke">${escape(edge.label)}</text>` : ""}`; }).join("");
  const nodes = graph.nodes.map((node) => {
    const {fill,stroke,text} = flowNodeVisual(graph,node);
    const shape = node.kind === "decision" ? `<polygon points="${node.x + 44},${node.y} ${node.x + 132},${node.y} ${node.x + 176},${node.y + 36} ${node.x + 132},${node.y + 72} ${node.x + 44},${node.y + 72} ${node.x},${node.y + 36}" fill="${fill}" stroke="${stroke}"/>` : `<rect x="${node.x}" y="${node.y}" width="176" height="72" rx="${node.kind === "process" ? 14 : 36}" fill="${fill}" stroke="${stroke}"/>`;
    return `${shape}<text x="${node.x + 88}" y="${node.y + 43}" text-anchor="middle" font-family="sans-serif" font-size="14" fill="${text}">${escape(node.label.slice(0, 18))}</text>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${maxX} ${maxY}" width="${maxX}" height="${maxY}"><defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8" fill="${theme.accent}"/></marker></defs><rect width="100%" height="100%" fill="${theme.paper}"/>${edges}${nodes}</svg>`;
}
