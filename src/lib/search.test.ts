import { describe, expect, it, vi } from "vitest";
import { getDb } from "./db/client";
import { searchLibrary } from "./db/search";
vi.mock("./db/client", () => ({ getDb: vi.fn() }));

describe("unified library search", () => {
  it("escapes SQL wildcards and searches note content and diagram nodes", async () => {
    const select = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes("FROM tasks")) return [{ id: "t", title: "任务", description: "说明", updated_at: "2026-11-02", status: "pending" }];
      if (sql.includes("FROM inspirations")) return [{ id: "i", content: "一个念头", created_at: "2026-11-02", status: "inbox" }];
      return [
        { id: "m", kind: "memo", subtype: "note", title: "笔记", content: "<b>a_b%</b>", updated_at: "2026-11-02", archived: 0 },
        { id: "map", kind: "mind-map", subtype: "mind-map", title: "读书", content: JSON.stringify({ id: "root", text: "root", children: [{ id: "node", text: "a_b%", children: [] }] }), updated_at: "2026-11-02" },
      ];
    });
    vi.mocked(getDb).mockResolvedValue({ select } as never);
    const results = await searchLibrary("a_b%");
    expect(results.map((r) => r.kind)).toEqual(["task", "memo", "mind-map", "inspiration"]);
    expect(results[1]).toMatchObject({ excerpt: "a_b%", label: "笔记" });
    expect(results[2]).toMatchObject({ nodeId: "node", label: "思维导图" });
    expect(select.mock.calls[0][1][0]).toBe("%a\\_b\\%%");
  });
});
