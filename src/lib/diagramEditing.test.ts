import { describe, expect, it } from "vitest";
import { DiagramHistory, copyFlowSelection, copyMindBranches, outlineToMindMap, pasteFlowSelection, pasteMindBranches } from "./diagramEditing";
import { flowchartSvg, parseFlowGraph } from "./flowchart";
import type { FlowGraph } from "@/types";

describe("diagram editing", () => {
  it("keeps nested lists within their headings and skips fenced code", () => {
    const root = outlineToMindMap("# 项目\n## 目标\n- 用户\n  - 反馈\n- [ ] 发布\n## 资源\n1. 文档\n```js\nignore\n```", "项目");
    expect(root.children.map((n) => n.text)).toEqual(["目标", "资源"]);
    expect(root.children[0].children.map((n) => n.text)).toEqual(["用户", "发布"]);
    expect(root.children[0].children[0].children[0].text).toBe("反馈");
    expect(root.children[1].children.map((n) => n.text)).toEqual(["文档"]);
  });
  it("copies a selected branch once and assigns new IDs when pasting", () => {
    const root = outlineToMindMap("- 父节点\n  - 子节点", "计划");
    const parent = root.children[0], child = parent.children[0];
    const copied = copyMindBranches(root, [parent.id, child.id]); expect(copied).toHaveLength(1);
    const pasted = pasteMindBranches(root, root.id, copied); expect(pasted.children).toHaveLength(2);
    expect(pasted.children[1].id).not.toBe(parent.id); expect(pasted.children[1].children[0].id).not.toBe(child.id);
    expect(root.children).toHaveLength(1);
  });
  it("undoes and redoes committed edits and discards redo after a new edit", () => {
    const h = new DiagramHistory<number>(); h.reset(1); h.push(1); expect(h.canUndo).toBe(false);
    h.push(2); h.push(3); expect(h.undo()).toBe(2); expect(h.redo()).toBe(3); h.undo(); h.push(4);
    expect(h.redo()).toBeNull(); expect(h.undo()).toBe(2); h.reset(9); expect(h.undo()).toBeNull();
  });
  it("copies only internal edges and preserves labels during paste and SVG export", () => {
    const graph: FlowGraph = { nodes: ["a", "b", "c"].map((id, i) => ({ id, kind: "process", label: id, x: 20, y: i * 140 })), edges: [{ id: "ab", from: "a", to: "b", label: "是 <继续>" }, { id: "bc", from: "b", to: "c" }] };
    const copied = copyFlowSelection(graph, ["a", "b"]); expect(copied.edges).toHaveLength(1);
    const pasted = pasteFlowSelection(graph, copied); expect(pasted.graph.nodes).toHaveLength(5);
    expect(pasted.graph.edges[2]).toMatchObject({ from: pasted.ids[0], to: pasted.ids[1], label: "是 <继续>" });
    expect(flowchartSvg(pasted.graph)).toContain("是 &lt;继续&gt;");
    expect(() => parseFlowGraph(JSON.stringify({ ...graph, edges: [...graph.edges, graph.edges[0]] }))).toThrow();
  });
});
