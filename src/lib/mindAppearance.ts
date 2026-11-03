import type { MindNode, MindStyle } from "@/types";
import { DIAGRAM_THEMES } from "./diagramLayout";

export const MIND_STYLES: { id: MindStyle; name: string; description: string }[] = [
  { id: "card", name: "圆角卡片", description: "边界清晰，适合项目梳理" },
  { id: "branch", name: "轻盈分支", description: "以线承载文字，适合知识展开" },
  { id: "pill", name: "柔和胶囊", description: "饱满色块，适合灵感与生活" },
  { id: "outline", name: "结构线框", description: "简洁方正，适合逻辑与汇报" },
];
export const MIND_LAYOUTS = [
  { id: "balanced", name: "左右展开" }, { id: "right", name: "向右展开" },
  { id: "left", name: "向左展开" }, { id: "down", name: "组织结构" },
] as const;
export const MIND_FONT = '"Microsoft YaHei", "PingFang SC", sans-serif';

export function blendColor(color: string, base: string, weight: number): string {
  return "#" + [1, 3, 5].map((i) => Math.round(parseInt(color.slice(i, i + 2), 16) * weight + parseInt(base.slice(i, i + 2), 16) * (1 - weight)).toString(16).padStart(2, "0")).join("");
}
export function contrastText(fill: string): string {
  const rgb = [1, 3, 5].map((i) => { const c = parseInt(fill.slice(i, i + 2), 16) / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; });
  const luminance = rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
  const white = 1.05 / (luminance + .05), dark = (luminance + .05) / .066;
  return dark >= 4.5 && dark > white ? "#172333" : white >= 4.5 ? "#ffffff" : "#000000";
}
const units = (text: string) => Array.from(text).reduce((sum, c) => sum + (/[^\u0000-\u00ff]/.test(c) ? 1 : .56), 0);
/** Shared wrapping keeps the editable canvas and exported diagrams in agreement. */
export function mindTextLines(text: string, width: number, fontSize: number): string[] {
  const limit = (width - 32) / fontSize, lines: string[] = []; let line = "";
  for (const char of Array.from(text)) {
    if (char === "\n" || (line && units(line + char) > limit)) { lines.push(line); line = ""; }
    if (char !== "\n") line += char;
  }
  if (line || !lines.length) lines.push(line);
  if (lines.length > 4) return [...lines.slice(0, 3), lines[3].slice(0, -1) + "…"];
  return lines;
}
export function mindMetrics(node: MindNode, depth: number, root: MindNode) {
  const fontSize = depth === 0 ? 18 : depth === 1 ? 15 : 14;
  const width = Math.round(Math.min(depth === 0 ? 264 : 224, Math.max(depth === 0 ? 188 : 148, units(node.text) * fontSize + 38)));
  const lines = mindTextLines(node.text, width, fontSize), lineHeight = Math.round(fontSize * 1.5);
  const height = Math.max(depth === 0 ? 64 : depth === 1 ? 52 : 44, lines.length * lineHeight + (root.density === "compact" ? 16 : 22));
  return { width, height, lines, fontSize, lineHeight };
}
export function mindNodeVisual(root: MindNode, node: MindNode, depth: number, branch: number) {
  const theme = DIAGRAM_THEMES[root.theme ?? "sky"], style = root.style ?? "card";
  const color = node.color ?? (depth === 0 ? theme.root : root.colorMode === "single" ? theme.accent : theme.palette[Math.max(0, branch) % theme.palette.length]);
  const solid = depth === 0 || (style === "pill" && depth === 1);
  const underline = style === "branch" && depth > 1;
  const fill = solid ? color : underline ? theme.paper : style === "pill" || (style === "branch" && depth === 1) ? blendColor(color, theme.surface, .14) : theme.surface;
  const stroke = solid ? color : style === "card" ? blendColor(color, theme.paper, .52) : style === "pill" ? fill : color;
  return { color, fill, stroke, text: solid ? contrastText(fill) : theme.text, radius: style === "pill" ? 40 : style === "outline" ? 4 : depth === 0 ? 16 : 10, strokeWidth: underline ? 2 : 1.3, underline, fontWeight: depth < 2 ? 650 : 500 };
}
export function mindBranchVisual(root: MindNode, node: MindNode, depth: number, branch: number) {
  const visual = mindNodeVisual(root, node, depth, branch);
  return { color: visual.color, width: root.style === "branch" ? depth === 1 ? 3 : 1.7 : 1.6 };
}
export function clearMindColors(node: MindNode): MindNode {
  const { color: _color, ...rest } = node;
  return { ...rest, children: node.children.map(clearMindColors) };
}
export function mindNodeCss(root: MindNode, node: MindNode, depth: number, branch: number) {
  const v = mindNodeVisual(root,node,depth,branch), m = mindMetrics(node,depth,root), theme = DIAGRAM_THEMES[root.theme ?? "sky"];
  return { width:m.width, height:m.height, minHeight:m.height, fontSize:m.fontSize, lineHeight:m.lineHeight+"px", fontWeight:v.fontWeight, color:v.text, background:v.fill, borderRadius:v.radius,
    "--node-color":v.color, "--mind-stroke":v.stroke, "--mind-border":v.underline?"0":"1.3px", "--mind-bottom":v.underline?"2px":"1.3px", "--mind-surface":theme.surface, "--mind-text":theme.text };
}
