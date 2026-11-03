import { describe, expect, it } from "vitest";
import type { MindNode } from "@/types";
import { addMindChild, addMindSibling, layoutMindMap, mindOutline, parseMindNode, removeMindBranch, renameMindNode } from "./mindMap";

const root: MindNode = { id: "root", text: "计划", children: [{ id: "a", text: "准备", children: [] }] };

describe("mind map model", () => {
  it("edits branches without changing the source tree", () => {
    const added = addMindChild(root, "a");
    expect(added.root.children[0].children[0].id).toBe(added.selectedId);
    const sibling = addMindSibling(added.root, "a");
    expect(sibling.root.children).toHaveLength(2);
    expect(renameMindNode(sibling.root, sibling.selectedId, "执行").children[1].text).toBe("执行");
    expect(removeMindBranch(sibling.root, "a").children).toHaveLength(1);
    expect(root.children[0].children).toHaveLength(0);
  });

  it("rejects malformed or repeated nodes before importing", () => {
    expect(parseMindNode(JSON.stringify(root))).toEqual(root);
    expect(() => parseMindNode('{"id":"x","text":"a","children":[{"id":"x","text":"b","children":[]}]}')).toThrow();
  });

  it("places every node and exports a readable outline", () => {
    expect(layoutMindMap(root).nodes).toHaveLength(2);
    expect(mindOutline(root)).toBe("- 计划\n  - 准备\n");
  });
});
