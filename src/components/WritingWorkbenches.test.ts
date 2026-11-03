// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Memo } from "@/types";

const mocks = vi.hoisted(() => ({
  rows: [] as Memo[],
  fetch: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), convert: vi.fn(),
  state: {
    settings: { privacyMode: false }, searchTarget: null,
    setToast: vi.fn(), setNav: vi.fn(), clearSearchTarget: vi.fn(), openSearchTarget: vi.fn(),
    navigationGuard: null as (() => boolean) | null, setNavigationGuard: vi.fn(),
  },
}));
vi.mock("@/store/app", () => ({ useAppStore: Object.assign((selector: (state: typeof mocks.state) => unknown) => selector(mocks.state), { getState: () => mocks.state }) }));
vi.mock("@/lib/db", () => ({ fetchMemos: mocks.fetch, createMemo: mocks.create, updateMemo: mocks.update, deleteMemo: mocks.remove }));
vi.mock("@/lib/db/memos", () => ({ fetchMemos: mocks.fetch, createMemo: mocks.create, updateMemo: mocks.update, deleteMemo: mocks.remove }));
vi.mock("@/lib/knowledgeConversions", () => ({ noteToMindMap: mocks.convert }));
vi.mock("@/lib/db/knowledge", async (original) => ({ ...await original<object>(), fetchKnowledgeAssets: async () => [] }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => ({ writeTextFile: vi.fn() }));
import { MemosView } from "./MemosView";
import { QuickMemosView } from "./QuickMemosView";

let host: HTMLDivElement;
let root: Root;
const record = (patch: Partial<Memo> = {}): Memo => ({ id: "one", title: "周末计划", content: "去图书馆", kind: "note", format: "markdown", pinned: 0, archived: 0, created_at: "2026-11-03T09:00:00Z", updated_at: "2026-11-03T09:00:00Z", ...patch });
const button = (text: string) => {
  const match = [...host.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.trim() === text);
  if (!match) throw new Error("Missing button: " + text);
  return match;
};
const click = async (target: HTMLElement) => { await act(async () => { target.click(); }); };
const input = async (selector: string, value: string) => {
  const element = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks(); mocks.rows = [record()]; mocks.state.settings.privacyMode = false;
  mocks.state.openSearchTarget.mockReset(); mocks.convert.mockResolvedValue({ id: "generated-map" });
  mocks.state.setNavigationGuard.mockImplementation((guard) => { mocks.state.navigationGuard = guard; });
  mocks.fetch.mockImplementation(async () => mocks.rows.map((item) => ({ ...item })));
  mocks.update.mockImplementation(async (id: string, patch: Partial<Memo>) => { mocks.rows = mocks.rows.map((item) => item.id === id ? { ...item, ...patch } : item); });
  mocks.create.mockImplementation(async (content: string, title: string, format: Memo["format"], kind: Memo["kind"]) => {
    const item = record({ id: "new", content, title, format, kind }); mocks.rows.unshift(item); return item;
  });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

describe("writing workbenches", () => {
  it("opens a generated map only after releasing the save guard", async () => {
    let allowed = false;
    mocks.state.openSearchTarget.mockImplementation(() => { allowed = mocks.state.navigationGuard?.() ?? true; });
    await act(async () => root.render(createElement(MemosView)));
    await click(button("编辑")); await input('[aria-label="Markdown 正文"]', "## 目标\n- 完成设计");
    await click(button("大纲生成思维导图"));
    expect(mocks.rows[0].content).toBe("## 目标\n- 完成设计");
    expect(mocks.convert).toHaveBeenCalledWith("one", "周末计划", "## 目标\n- 完成设计");
    expect(allowed).toBe(true);
    expect(mocks.state.openSearchTarget).toHaveBeenCalledWith({ kind: "mind-map", id: "generated-map" });
  });
  it("saves note edits before switching modules", async () => {
    await act(async () => root.render(createElement(MemosView)));
    await click(button("编辑"));
    await input('[aria-label="Markdown 正文"]', "新的安排");
    await click(button("备忘录"));
    expect(mocks.rows[0].content).toBe("新的安排");
    expect(mocks.state.setNav).toHaveBeenCalledWith("memos");
  });

  it("keeps a failed save on screen and does not navigate", async () => {
    await act(async () => root.render(createElement(MemosView)));
    await click(button("编辑")); await input('[aria-label="Markdown 正文"]', "还没保存");
    mocks.update.mockRejectedValueOnce(new Error("disk full"));
    await click(button("备忘录"));
    expect(mocks.state.setNav).not.toHaveBeenCalled();
    expect(host.querySelector("[role=alert]")?.textContent).toContain("当前内容已保留");
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="Markdown 正文"]')?.value).toBe("还没保存");
  });

  it("preserves note edits when pinning and supports a collapsible library", async () => {
    await act(async () => root.render(createElement(MemosView)));
    await click(button("编辑")); await input('[aria-label="Markdown 正文"]', "置顶前的修改");
    await click(button("置顶笔记"));
    expect(mocks.rows[0]).toMatchObject({ content: "置顶前的修改", pinned: 1 });
    await click(host.querySelector('[aria-label="收起笔记目录"]')!);
    expect(host.querySelector(".notes-library")).toBeNull();
    await click(host.querySelector('[aria-label="展开笔记目录"]')!);
    expect(host.querySelector(".notes-library")).not.toBeNull();
  });

  it("opens a memo on its own page and saves before returning to cards", async () => {
    mocks.rows = [record({ kind: "memo" })];
    await act(async () => root.render(createElement(QuickMemosView)));
    await click(host.querySelector(".memo-board-card")!);
    expect(host.querySelector(".memo-board-grid")).toBeNull();
    await input('[aria-label="编辑备忘录"]', "带上借书证");
    await click(button("← 全部备忘录"));
    expect(mocks.rows[0].content).toBe("带上借书证");
    expect(host.querySelector(".memo-board-card")?.textContent).toContain("带上借书证");
  });

  it("preserves legacy rich text when converting a memo to a note", async () => {
    let allowed = false;
    mocks.state.openSearchTarget.mockImplementation(() => { allowed = mocks.state.navigationGuard?.() ?? true; });
    mocks.rows = [record({ kind: "memo", format: "richtext", content: "<p>保留<strong>加粗</strong></p>" })];
    await act(async () => root.render(createElement(QuickMemosView)));
    await click(host.querySelector(".memo-board-card")!);
    await click(button("整理成笔记 ↗"));
    expect(mocks.rows[0]).toMatchObject({ kind: "note", format: "richtext", content: "<p>保留<strong>加粗</strong></p>" });
    expect(mocks.state.openSearchTarget).toHaveBeenCalledWith({ kind: "memo", id: "one" });
    expect(allowed).toBe(true);
  });

  it("retains a capture draft through card editing and saves it on navigation", async () => {
    mocks.rows = [record({ kind: "memo" })];
    await act(async () => root.render(createElement(QuickMemosView)));
    await input('[aria-label="备忘录内容"]', "路上想到的新点子");
    await click(host.querySelector(".memo-board-card")!); await click(button("完成"));
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="备忘录内容"]')?.value).toBe("路上想到的新点子");
    await click(button("笔记"));
    expect(mocks.create).toHaveBeenCalledWith("路上想到的新点子", "路上想到的新点子", "markdown", "memo");
    expect(mocks.state.setNav).toHaveBeenCalledWith("notes");
  });

  it("does not erase a memo when an empty edit is submitted", async () => {
    mocks.rows = [record({ kind: "memo" })];
    await act(async () => root.render(createElement(QuickMemosView)));
    await click(host.querySelector(".memo-board-card")!); await input('[aria-label="编辑备忘录"]', "");
    await click(button("完成"));
    expect(mocks.update).not.toHaveBeenCalled();
    expect(host.querySelector("[role=alert]")?.textContent).toContain("不能为空");
    expect(host.querySelector(".memo-focus")).not.toBeNull();
  });

  it("guards external navigation until the note is saved", async () => {
    await act(async () => root.render(createElement(MemosView)));
    await click(button("编辑")); await input('[aria-label="Markdown 正文"]', "等待保存");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    expect(mocks.state.navigationGuard?.()).toBe(false);
    await click(button("完成"));
    expect(mocks.state.navigationGuard?.()).toBe(true);
    confirm.mockRestore();
  });
});
