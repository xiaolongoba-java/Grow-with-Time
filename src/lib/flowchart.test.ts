import { describe, expect, it } from "vitest";
import { flowchartSvg, parseFlowGraph } from "./flowchart";

describe("flowchart data", () => {
  it("accepts connected nodes and exports escaped SVG", () => {
    const graph = { nodes: [{ id: "a", kind: "start", label: "开始 <检查>", x: 40, y: 40 }, { id: "b", kind: "end", label: "结束", x: 40, y: 180 }], edges: [{ id: "e", from: "a", to: "b" }] };
    const parsed = parseFlowGraph(JSON.stringify(graph));
    expect(flowchartSvg(parsed)).toContain("&lt;检查&gt;");
  });
  it("rejects dangling edges", () => {
    expect(() => parseFlowGraph(JSON.stringify({ nodes: [{ id: "a", kind: "start", label: "开始", x: 0, y: 0 }], edges: [{ id: "e", from: "a", to: "missing" }] }))).toThrow();
  });
});
