import type { MindNode } from "@/types";
import { createId } from "@/lib/dates";
import { DIAGRAM_THEMES } from "./diagramLayout";
import { MIND_FONT, MIND_LAYOUTS, MIND_STYLES, mindBranchVisual, mindMetrics, mindNodeVisual } from "./mindAppearance";

export function parseMindNode(raw: string): MindNode {
  const value: unknown = JSON.parse(raw);
  const ids = new Set<string>();
  const visit = (node: unknown, depth: number): MindNode => {
    if (!node || typeof node !== "object" || depth > 24 || ids.size >= 2000) throw new Error("导图结构无效或过大");
    const item = node as Record<string, unknown>;
    if (typeof item.id !== "string" || !item.id || ids.has(item.id) || typeof item.text !== "string" || !Array.isArray(item.children)) throw new Error("导图节点无效");
    ids.add(item.id);
    if (item.collapsed !== undefined && typeof item.collapsed !== "boolean") throw new Error("折叠状态无效");
    if (item.color !== undefined && (typeof item.color !== "string" || !/^#[0-9a-f]{6}$/i.test(item.color))) throw new Error("节点颜色无效");
    if (item.layout !== undefined && !MIND_LAYOUTS.some((l) => l.id === item.layout)) throw new Error("导图布局无效");
    if (item.theme !== undefined && (typeof item.theme !== "string" || !Object.prototype.hasOwnProperty.call(DIAGRAM_THEMES, item.theme))) throw new Error("导图主题无效");
    if (item.style !== undefined && !MIND_STYLES.some((s) => s.id === item.style)) throw new Error("导图样式无效");
    if (item.density !== undefined && !["compact","comfortable","roomy"].includes(String(item.density))) throw new Error("导图间距无效");
    if (item.branchLine !== undefined && !["curve","orthogonal","straight"].includes(String(item.branchLine))) throw new Error("导图线型无效");
    if (item.colorMode !== undefined && !["branch","single"].includes(String(item.colorMode))) throw new Error("导图配色方式无效");
    const appearance: Partial<MindNode> = {};
    for (const key of ["layout", "theme", "style", "density", "branchLine", "colorMode"] as const) if (item[key] !== undefined) Object.assign(appearance, { [key]: item[key] });
    return { id: item.id, text: item.text.slice(0, 160), children: item.children.map((child) => visit(child, depth + 1)), ...(item.collapsed === undefined ? {} : { collapsed: item.collapsed as boolean }), ...(item.color ? { color: item.color as string } : {}), ...appearance };
  };
  return visit(value, 0);
}

export function findMindNode(root: MindNode, id: string): MindNode | null {
  if (root.id === id) return root;
  for (const child of root.children) {
    const found = findMindNode(child, id);
    if (found) return found;
  }
  return null;
}

export function renameMindNode(root: MindNode, id: string, text: string): MindNode {
  return root.id === id
    ? { ...root, text: text.trim() || "未命名主题" }
    : { ...root, children: root.children.map((child) => renameMindNode(child, id, text)) };
}

export function addMindChild(root: MindNode, id: string): { root: MindNode; selectedId: string } {
  const selectedId = createId();
  const visit = (node: MindNode): MindNode => node.id === id
    ? { ...node, children: [...node.children, { id: selectedId, text: "新主题", children: [] }] }
    : { ...node, children: node.children.map(visit) };
  return { root: visit(root), selectedId };
}

export function addMindSibling(root: MindNode, id: string): { root: MindNode; selectedId: string } {
  if (root.id === id) return addMindChild(root, id);
  const selectedId = createId();
  const visit = (node: MindNode): MindNode => {
    const index = node.children.findIndex((child) => child.id === id);
    if (index >= 0) {
      const children = [...node.children];
      children.splice(index + 1, 0, { id: selectedId, text: "新主题", children: [] });
      return { ...node, children };
    }
    return { ...node, children: node.children.map(visit) };
  };
  return { root: visit(root), selectedId };
}

export function removeMindBranch(root: MindNode, id: string): MindNode {
  if (root.id === id) return root;
  return { ...root, children: root.children.filter((child) => child.id !== id).map((child) => removeMindBranch(child, id)) };
}

export function mindOutline(root: MindNode): string {
  const lines: string[] = [];
  const visit = (node: MindNode, depth: number) => {
    lines.push(`${"  ".repeat(depth)}- ${node.text}`);
    node.children.forEach((child) => visit(child, depth + 1));
  };
  visit(root, 0);
  return lines.join("\n") + "\n";
}

export type MindPlacement = { node: MindNode; x: number; y: number; width: number; height: number; depth: number; branch: number; parentId: string | null; side: -1 | 0 | 1 };
export function layoutMindMap(root: MindNode): { nodes: MindPlacement[]; width: number; height: number } {
  const nodes: MindPlacement[] = [], down = root.layout === "down";
  const gap = root.density === "compact" ? 18 : root.density === "roomy" ? 46 : 30;
  const levelGap = root.density === "compact" ? 48 : root.density === "roomy" ? 98 : 72;
  const visible = (n: MindNode) => n.collapsed ? [] : n.children;
  const metrics = new Map<string, ReturnType<typeof mindMetrics>>(), spans = new Map<string, number>(), depthHeights: number[] = [];
  const measure = (n: MindNode, depth: number): number => {
    const m = mindMetrics(n, depth, root); metrics.set(n.id, m); depthHeights[depth] = Math.max(depthHeights[depth] ?? 0, m.height);
    const children = visible(n), sum = children.reduce((s,c) => s + measure(c, depth + 1), 0) + Math.max(0, children.length - 1) * gap;
    const span = Math.max(down ? m.width : m.height, sum); spans.set(n.id, span); return span;
  };
  measure(root, 0);
  const add = (n: MindNode, x: number, y: number, depth: number, branch: number, parentId: string | null, side: MindPlacement["side"]) => {
    const { width, height } = metrics.get(n.id)!; const item = {node:n,x,y,width,height,depth,branch,parentId,side}; nodes.push(item); return item;
  };
  if (down) {
    const tops = depthHeights.map((_,i) => depthHeights.slice(0,i).reduce((sum,h) => sum + h + levelGap, 0));
    const visit = (n: MindNode, left: number, depth: number, parentId: string | null, branch: number) => {
      const span = spans.get(n.id)!, item = add(n, left + (span - metrics.get(n.id)!.width) / 2, tops[depth], depth, branch, parentId, 0);
      const children = visible(n), total = children.reduce((s,c) => s + spans.get(c.id)!, 0) + Math.max(0,children.length-1)*gap;
      let cursor = left + (span - total)/2;
      children.forEach((child,i) => { visit(child,cursor,depth+1,item.node.id,depth===0?i:branch); cursor += spans.get(child.id)! + gap; });
    };
    visit(root,0,0,null,-1);
  } else {
    const origin = add(root,0,-metrics.get(root.id)!.height/2,0,-1,null,1);
    const children = visible(root), groups: MindNode[][] = [[], []], weights = [0,0];
    children.forEach((child) => { const side = root.layout === "left" ? 0 : root.layout === "balanced" && weights[1] > weights[0] ? 0 : 1; groups[side].push(child); weights[side] += spans.get(child.id)! + gap; });
    const visit = (n: MindNode, parent: MindPlacement, top: number, depth: number, branch: number, side: -1 | 1) => {
      const m = metrics.get(n.id)!, span = spans.get(n.id)!;
      const item = add(n,side===1?parent.x+parent.width+levelGap:parent.x-levelGap-m.width,top+(span-m.height)/2,depth,branch,parent.node.id,side);
      const children = visible(n), total = children.reduce((s,c) => s + spans.get(c.id)!,0) + Math.max(0,children.length-1)*gap;
      let cursor=top+(span-total)/2;
      children.forEach((c) => { visit(c,item,cursor,depth+1,branch,side); cursor += spans.get(c.id)!+gap; });
    };
    groups.forEach((group,i) => { let top=-(group.reduce((s,c)=>s+spans.get(c.id)!,0)+Math.max(0,group.length-1)*gap)/2; group.forEach((c) => { visit(c,origin,top,1,children.indexOf(c),i===0?-1:1);top+=spans.get(c.id)!+gap; }); });
  }
  const dx=64-Math.min(...nodes.map((n)=>n.x)),dy=64-Math.min(...nodes.map((n)=>n.y));nodes.forEach((n)=>{n.x+=dx;n.y+=dy;});
  return { nodes, width: Math.ceil(Math.max(...nodes.map((n)=>n.x+n.width))+64), height: Math.ceil(Math.max(...nodes.map((n)=>n.y+n.height))+64) };
}

export function mindConnector(parent: MindPlacement, item: MindPlacement, root?: MindNode): string {
  const down = item.side === 0, underline = root?.style === "branch";
  const sx = parent.x + (down ? parent.width/2 : item.side === 1 ? parent.width : 0), sy = parent.y + (down ? parent.height : underline && parent.depth>1 ? parent.height-2 : parent.height/2);
  const ex = item.x + (down ? item.width/2 : item.side === 1 ? 0 : item.width), ey = item.y + (down ? 0 : underline && item.depth>1 ? item.height-2 : item.height/2);
  const route = root?.branchLine ?? (root?.style === "outline" || down ? "orthogonal" : "curve");
  if (route === "straight") return `M ${sx} ${sy} L ${ex} ${ey}`;
  if (route === "orthogonal") return down ? `M ${sx} ${sy} V ${(sy+ey)/2} H ${ex} V ${ey}` : `M ${sx} ${sy} H ${(sx+ex)/2} V ${ey} H ${ex}`;
  return down ? `M ${sx} ${sy} C ${sx} ${(sy+ey)/2}, ${ex} ${(sy+ey)/2}, ${ex} ${ey}` : `M ${sx} ${sy} C ${(sx+ex)/2} ${sy}, ${(sx+ex)/2} ${ey}, ${ex} ${ey}`;
}
export function mindBranchColor(branch: number, theme: MindNode["theme"] = "sky"): string { const colors = DIAGRAM_THEMES[theme ?? "sky"].palette; return colors[Math.max(0,branch)%colors.length]; }

export function mindMapSvg(root: MindNode): string {
  const { nodes, width, height } = layoutMindMap(root);
  const theme = DIAGRAM_THEMES[root.theme ?? "sky"];
  const positions = new Map(nodes.map((item) => [item.node.id, item]));
  const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  const links = nodes.filter((item) => item.parentId).map((item) => {
    const parent = positions.get(item.parentId!)!;
    const line = mindBranchVisual(root,item.node,item.depth,item.branch);
    return `<path d="${mindConnector(parent,item,root)}" fill="none" stroke="${line.color}" stroke-width="${line.width}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }).join("");
  const cards = nodes.map((n) => {
    const v=mindNodeVisual(root,n.node,n.depth,n.branch),m=mindMetrics(n.node,n.depth,root);
    const shape=v.underline?`<path d="M ${n.x} ${n.y+n.height-2} H ${n.x+n.width}" stroke="${v.stroke}" stroke-width="${v.strokeWidth}"/>`:`<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="${v.radius}" fill="${v.fill}" stroke="${v.stroke}" stroke-width="${v.strokeWidth}"/>`;
    const y=n.y+(n.height-m.lines.length*m.lineHeight)/2+m.lineHeight*.76;
    return `<g><title>${escape(n.node.text)}</title>${shape}<text fill="${v.text}" text-anchor="middle" font-family="${escape(MIND_FONT)}" font-size="${m.fontSize}" font-weight="${v.fontWeight}">${m.lines.map((line,i)=>`<tspan x="${n.x+n.width/2}" y="${y+i*m.lineHeight}">${escape(line)}</tspan>`).join("")}</text>${n.node.collapsed&&n.node.children.length?`<g><circle cx="${n.x+n.width}" cy="${n.y+n.height}" r="10" fill="${theme.surface}" stroke="${v.color}"/><text x="${n.x+n.width}" y="${n.y+n.height+3}" fill="${theme.text}" font-size="9" text-anchor="middle">+${n.node.children.length}</text></g>`:""}</g>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${theme.paper}"/>${links}${cards}</svg>`;
}
