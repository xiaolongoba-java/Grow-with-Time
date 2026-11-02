import { describe, expect, it, vi } from "vitest";
import { getDb } from "./db/client";
import { searchLibrary } from "./db/search";

vi.mock("./db/client", () => ({ getDb: vi.fn() }));

describe("unified library search", () => {
  it("escapes SQL wildcards and groups task, memo, and inspiration matches", async () => {
    const select = vi.fn()
      .mockResolvedValueOnce([{ id: "t", title: "任务", description: "说明", updated_at: "2026-11-02", status: "pending" }])
      .mockResolvedValueOnce([{ id: "m", title: "备忘", content: "<b>内容</b>", updated_at: "2026-11-02", archived: 0 }])
      .mockResolvedValueOnce([{ id: "i", content: "一个念头", created_at: "2026-11-02", status: "inbox" }]);
    vi.mocked(getDb).mockResolvedValue({ select } as never);
    const results = await searchLibrary("a_b%");
    expect(results.map((item) => item.kind)).toEqual(["task", "memo", "inspiration"]);
    expect(results[1].excerpt).toBe(" 内容 ");
    expect(select.mock.calls[0][1][0]).toBe("%a\\_b\\%%");
  });
});
