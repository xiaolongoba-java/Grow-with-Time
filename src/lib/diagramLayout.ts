import type { DiagramTheme, FlowEdge, FlowGraph, FlowNode, MindNode } from "@/types";
type DiagramPalette = { name: string; description: string; root: string; accent: string; paper: string; surface: string; text: string; muted: string; palette: string[] };
export const DIAGRAM_THEMES: Record<DiagramTheme, DiagramPalette> = {
  sky: { name: "晴空", description: "清透蓝调 · 日常梳理", root: "#2d68b5", accent: "#4779b6", paper: "#f6f9fe", surface: "#ffffff", text: "#283b55", muted: "#667b95", palette: ["#4a7bc4", "#2d938c", "#bd7750", "#8e70b5", "#ad8a37"] },
  forest: { name: "青林", description: "草木绿意 · 温和专注", root: "#276c59", accent: "#418976", paper: "#f3f8f4", surface: "#ffffff", text: "#263e35", muted: "#677d70", palette: ["#378773", "#8a9544", "#b47d55", "#538c99", "#8c739c"] },
  ink: { name: "墨蓝", description: "沉静克制 · 项目汇报", root: "#34465f", accent: "#596f90", paper: "#f4f6f9", surface: "#ffffff", text: "#283649", muted: "#6b7a8d", palette: ["#546e95", "#6b8191", "#48828b", "#80728f", "#9a8063"] },
  apricot: { name: "杏橙", description: "明亮暖调 · 灵感发散", root: "#a3532e", accent: "#b66a40", paper: "#fdf7ee", surface: "#fffdf9", text: "#503d30", muted: "#8a735c", palette: ["#c47a3f", "#4e9293", "#af6673", "#7d8c4c", "#9a7bae"] },
  lilac: { name: "藤紫", description: "柔和层次 · 知识整理", root: "#69539a", accent: "#8a6db5", paper: "#f8f5fc", surface: "#ffffff", text: "#403651", muted: "#80718e", palette: ["#9270b6", "#6d90bc", "#bc7d9d", "#58998a", "#b08d55"] },
  rose: { name: "蔷薇", description: "轻暖粉调 · 生活记录", root: "#a34f6c", accent: "#b56b87", paper: "#fcf5f7", surface: "#fffdfd", text: "#4e3440", muted: "#8e7280", palette: ["#bb6e89", "#9779b1", "#5c9998", "#b18e4f", "#6f8eb1"] },
  ocean: { name: "海盐", description: "蓝绿相映 · 学习计划", root: "#256d7c", accent: "#368999", paper: "#f0f8fa", surface: "#fbfefe", text: "#26434a", muted: "#63818a", palette: ["#36929f", "#547fba", "#8e7bb0", "#b88c56", "#61966b"] },
  midnight: { name: "星夜", description: "深色画布 · 夜间思考", root: "#a9c7f2", accent: "#92b7e9", paper: "#182333", surface: "#253448", text: "#e5edf7", muted: "#a9b7cb", palette: ["#99bdf0", "#81c6b8", "#deb781", "#b8a2df", "#df9eb5"] },
};
export function updateMindStyle(root: MindNode, id: string, patch: Partial<Pick<MindNode, "collapsed" | "color">>): MindNode {
  return root.id === id ? { ...root, ...patch } : { ...root, children: root.children.map((child) => updateMindStyle(child, id, patch)) };
}
export function unfoldMindPath(root: MindNode, id: string): MindNode {
  const contains = (n: MindNode): boolean => n.id === id || n.children.some(contains);
  return contains(root) ? { ...root, collapsed: false, children: root.children.map((n) => contains(n) ? unfoldMindPath(n, id) : n) } : root;
}
export function flowConnector(from: FlowNode, to: FlowNode, edge: FlowEdge) {
  const horizontal = edge.direction === "horizontal" || (edge.direction !== "vertical" && Math.abs(to.x - from.x) > Math.abs(to.y - from.y));
  const forward = horizontal ? to.x >= from.x : to.y >= from.y;
  const sx = horizontal ? from.x + (forward ? 176 : 0) : from.x + 88;
  const sy = horizontal ? from.y + 36 : from.y + (forward ? 72 : 0);
  const ex = horizontal ? to.x + (forward ? 0 : 176) : to.x + 88;
  const ey = horizontal ? to.y + 36 : to.y + (forward ? 0 : 72);
  const mx = (sx + ex) / 2, my = (sy + ey) / 2;
  const d = edge.route === "straight" ? `M ${sx} ${sy} L ${ex} ${ey}` : edge.route === "orthogonal" ? horizontal ? `M ${sx} ${sy} H ${mx} V ${ey} H ${ex}` : `M ${sx} ${sy} V ${my} H ${ex} V ${ey}` : horizontal ? `M ${sx} ${sy} C ${mx} ${sy}, ${mx} ${ey}, ${ex} ${ey}` : `M ${sx} ${sy} C ${sx} ${my}, ${ex} ${my}, ${ex} ${ey}`;
  return { d, labelX: mx, labelY: my - 9 };
}
/** Layer the condensation graph, so cycles and disconnected components remain finite. */
export function autoLayoutFlow(graph: FlowGraph, direction: "vertical" | "horizontal" = "vertical"): FlowGraph {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const outgoing = new Map(graph.nodes.map((n) => [n.id, graph.edges.filter((e) => e.from === n.id).map((e) => e.to)]));
  const index = new Map<string, number>(), low = new Map<string, number>(), stack: string[] = [], active = new Set<string>(), components: string[][] = []; let next = 0;
  const visit = (id: string) => {
    index.set(id,next); low.set(id,next++); stack.push(id); active.add(id);
    for (const target of outgoing.get(id) ?? []) { if (!byId.has(target)) continue; if (!index.has(target)) { visit(target); low.set(id,Math.min(low.get(id)!,low.get(target)!)); } else if (active.has(target)) low.set(id,Math.min(low.get(id)!,index.get(target)!)); }
    if (low.get(id) === index.get(id)) { const component: string[] = []; let member: string; do { member = stack.pop()!; active.delete(member); component.push(member); } while (member !== id); components.push(component.reverse()); }
  };
  graph.nodes.forEach((n) => { if (!index.has(n.id)) visit(n.id); });
  const group = new Map(components.flatMap((ids,i) => ids.map((id) => [id,i] as const)));
  const edges = components.map(() => new Set<number>()), indegree = components.map(() => 0), levels = components.map(() => 0);
  graph.edges.forEach((e) => { const a=group.get(e.from)!,b=group.get(e.to)!; if(a!==b && !edges[a].has(b)) { edges[a].add(b); indegree[b]++; } });
  const queue = indegree.flatMap((n,i)=>n===0?[i]:[]);
  for(let i=0;i<queue.length;i++) for(const target of edges[queue[i]]) { levels[target]=Math.max(levels[target],levels[queue[i]]+1); if(--indegree[target]===0) queue.push(target); }
  const layers = new Map<number,string[]>(); graph.nodes.forEach((n)=>{const level=levels[group.get(n.id)!]; layers.set(level,[...(layers.get(level)??[]),n.id]);});
  const positions = new Map<string,{x:number;y:number}>();
  // Wrap very wide layers to keep all positions inside the persisted coordinate limits.
  let major = 0;
  for(const [,ids] of [...layers].sort((a,b)=>a[0]-b[0])) { ids.forEach((id,i)=>positions.set(id,direction==="vertical"?{x:64+(i%30)*244,y:64+(major+Math.floor(i/30))*148}:{x:64+(major+Math.floor(i/30))*244,y:64+(i%30)*148})); major += Math.ceil(ids.length/30); }
  // Deep chains use a compact grid instead of creating an unopenable chart.
  if ([...positions.values()].some((p)=>p.x>10000||p.y>10000)) graph.nodes.forEach((n,i)=>positions.set(n.id,{x:64+(i%10)*244,y:64+Math.floor(i/10)*148}));
  return { ...graph, nodes: graph.nodes.map((n)=>({...n,...positions.get(n.id)!})) };
}
export function alignFlowNodes(graph: FlowGraph, selected: string[], mode: "left" | "top" | "center-x" | "center-y" | "distribute-x" | "distribute-y"): FlowGraph {
  const nodes = graph.nodes.filter((n)=>selected.includes(n.id)); if(nodes.length<2)return graph;
  const axis = mode.endsWith("y") || mode === "top" ? "y" : "x";
  const sorted = [...nodes].sort((a,b)=>a[axis]-b[axis]); const first=sorted[0][axis],last=sorted.at(-1)![axis];
  const values = new Map(sorted.map((n,i)=>[n.id,mode.startsWith("distribute")?first+(last-first)*i/(nodes.length-1):mode.startsWith("center")?(first+last)/2:first]));
  return {...graph,nodes:graph.nodes.map((n)=>values.has(n.id)?{...n,[axis]:Math.round(values.get(n.id)!)}:n)};
}
