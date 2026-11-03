// @vitest-environment happy-dom
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseClient } from "./db/client";
import { addKnowledgeAssets, addKnowledgeLink, deleteKnowledgeDocument, fetchKnowledgeAssets, fetchKnowledgeDocuments, fetchKnowledgeLinks, fetchKnowledgeMetadata, removeKnowledgeNotebook, saveKnowledgeMetadata, saveKnowledgeNotebook } from "./db/knowledge";
import { createMemo, updateMemo } from "./db/memos";
import { removeKnowledgeAsset } from "./db/knowledge";
import { imageMarkup, renderRichNote } from "./noteContent";
import { mindMapToNote, noteToMindMap } from "./knowledgeConversions";
import { exportBackup, importBackup } from "./db/backup";
import { validateBackupPayload } from "./backup";
import { createNoteTemplate, createTasksFromNote } from "./db/knowledgeWorkflows";
import { createProject } from "./db/projects";
import { createMindMap, fetchMindMaps } from "./db/mindMaps";
import { templateMindMap } from "./knowledgeTemplates";

let db: DatabaseSync;
function bindings(args: unknown[] = []) { return Object.fromEntries(args.map((value, index) => ["$" + (index + 1), value ?? null])) as Record<string, SQLInputValue>; }
const client = {
  select: async <T,>(sql: string, args?: unknown[]): Promise<T> => db.prepare(sql).all(bindings(args)) as T,
  execute: async (sql: string, args?: unknown[]) => { const result = db.prepare(sql).run(bindings(args)); return { rowsAffected: Number(result.changes), lastInsertId: Number(result.lastInsertRowid) }; },
};
vi.mock("./db/client", async (original) => ({ ...await original<object>(), getDb: async () => client, withTransaction: async (fn: () => Promise<unknown>) => fn(), withAtomicTransaction: async (fn: (db: DatabaseClient) => Promise<unknown>) => {
  db.exec("BEGIN"); try { const result = await fn(client); db.exec("COMMIT"); return result; } catch (e) { db.exec("ROLLBACK"); throw e; }
} }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async (command: string, args: { statements: { sql: string; params?: unknown[]; values?: unknown[] }[] }) => {
  if (command !== "execute_database_batch") throw new Error(command);
  db.exec("BEGIN"); try { for (const s of args.statements) await client.execute(s.sql, s.params ?? s.values); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; }
} }));
beforeEach(() => {
  db = new DatabaseSync(":memory:");
  const source = readFileSync("src-tauri/src/lib.rs", "utf8");
  const migrations = [...source.matchAll(/sql:\s*r#"([\s\S]*?)"#/g)];
  expect(migrations).toHaveLength(34);
  for (const migration of migrations) db.exec(migration[1]);
});
afterEach(() => db.close());

describe("knowledge persistence with real SQLite", () => {
  it("round-trips styled maps without losing hidden branches or appearance settings", async () => {
    const root={...templateMindMap("life-map"),theme:"midnight" as const,layout:"left" as const,density:"compact" as const,branchLine:"straight" as const,colorMode:"single" as const};
    root.children[0].collapsed=true;root.children[0].color="#8ac4b1";
    const map=await createMindMap(root.text,root),backup=await exportBackup();
    await deleteKnowledgeDocument("mind-map",map.id);await importBackup(backup);
    const restored=(await fetchMindMaps()).find((m)=>m.id===map.id)!;expect(JSON.parse(restored.root_json)).toEqual(root);
  });
  it("restores inline image references and prevents deleting images still used in a note", async () => {
    const memo=await createMemo("", "图片笔记", "richtext", "note");
    const [asset]=await addKnowledgeAssets("memo",memo.id,[new File(["image"],"图.png",{type:"image/png"})]);
    await updateMemo(memo.id,{content:imageMarkup(asset,"richtext")});
    await expect(removeKnowledgeAsset(asset.id)).rejects.toThrow();
    const backup=await exportBackup();const stored=backup.memos!.find((m)=>m.id===memo.id)!;
    expect(stored.content).toContain(asset.id);expect(stored.content).not.toContain("data:image");
    await importBackup(backup);expect(renderRichNote(stored.content,await fetchKnowledgeAssets("memo",memo.id))).toContain(asset.data_url);
    await updateMemo(memo.id,{content:"<p>图片已移出正文</p>"});await removeKnowledgeAsset(asset.id);
    expect(await fetchKnowledgeAssets("memo",memo.id)).toEqual([]);
  });
  it("converts a meeting checklist atomically, skips duplicates and preserves project links", async () => {
    const memo=await createNoteTemplate("meeting"),project=await createProject("产品迭代");
    await addKnowledgeLink("memo",memo.id,"project",project.id);
    const tasks=await createTasksFromNote(memo.id,["联系客户","确认排期","联系客户"],project.id);
    expect(tasks).toHaveLength(2);expect(tasks.every((t)=>t.project_id===project.id)).toBe(true);
    expect(await createTasksFromNote(memo.id,["联系客户"],project.id)).toEqual([]);
    expect(await fetchKnowledgeLinks("memo",memo.id)).toHaveLength(3);
    await expect(createTasksFromNote(memo.id,["不能出现"],"missing-project")).rejects.toThrow();
    const backup=await exportBackup();await importBackup(backup);
    expect(await fetchKnowledgeLinks("project",project.id)).toHaveLength(1);
    expect(await client.select<unknown[]>("SELECT id FROM tasks WHERE title='不能出现'")).toEqual([]);
  });
  it("creates a weekly review with source tasks and Shiguang content", async () => {
    const memo=await createMemo("来源");const [task]=await createTasksFromNote(memo.id,["本周成果"],null);
    const today=new Date();const date=[today.getFullYear(),String(today.getMonth()+1).padStart(2,"0"),String(today.getDate()).padStart(2,"0")].join("-");
    await client.execute("UPDATE tasks SET status='completed',completed_at=$1 WHERE id=$2",[today.toISOString(),task.id]);
    await client.execute("INSERT INTO daily_reflections(id,reflection_date,harvest,created_at,updated_at) VALUES('reflection',$1,'有意义的收获',$2,$2)",[date,today.toISOString()]);
    const review=await createNoteTemplate("weekly");expect(review.content).toContain("本周成果");expect(review.content).toContain("有意义的收获");expect(await fetchKnowledgeLinks("memo",review.id)).toHaveLength(1);
  });
  it("organizes notes and generated maps together and keeps source links", async () => {
    const memo = await createMemo("## 用户\n- 反馈", "计划", "markdown", "note");
    const book = await saveKnowledgeNotebook("产品"); await saveKnowledgeMetadata("memo", memo.id, book, "#需求, 需求, 研究");
    const map = await noteToMindMap(memo.id, memo.title, memo.content);
    expect(await fetchKnowledgeMetadata("mind-map", map.id)).toMatchObject({ notebook_id: book, tags_json: '["需求","研究"]' });
    expect(await fetchKnowledgeLinks("mind-map", map.id)).toHaveLength(1);
    const docs = await fetchKnowledgeDocuments(); expect(docs).toHaveLength(2);
    expect(docs.find((d) => d.kind === "mind-map")?.content).toContain("反馈");
    await removeKnowledgeNotebook(book);
    expect((await fetchKnowledgeDocuments()).every((d) => d.notebook_id === null)).toBe(true);
    expect(await fetchKnowledgeLinks("memo", memo.id)).toHaveLength(1);
    const noteId = await mindMapToNote(map.id, JSON.parse(map.root_json));
    expect(await fetchKnowledgeLinks("memo", noteId)).toHaveLength(1);
  });
  it("round-trips attachments and classification through export and restore", async () => {
    const memo = await createMemo("附件测试", "资料", "markdown", "note");
    const book = await saveKnowledgeNotebook("收集"); await saveKnowledgeMetadata("memo", memo.id, book, "参考");
    await addKnowledgeAssets("memo", memo.id, [new File(["hello"], "资料.txt", { type: "text/plain" })]);
    const backup = await exportBackup(); expect(backup.version).toBe(13); expect(backup.knowledgeAssets).toHaveLength(1);
    validateBackupPayload(backup);
    await deleteKnowledgeDocument("memo", memo.id); expect(await fetchKnowledgeAssets("memo", memo.id)).toEqual([]);
    await importBackup(backup);
    expect((await fetchKnowledgeAssets("memo", memo.id))[0]).toMatchObject({ name: "资料.txt", size: 5, data_url: "data:text/plain;base64,aGVsbG8=" });
    expect((await fetchKnowledgeMetadata("memo", memo.id))?.notebook_id).toBe(book);
  });
  it("preserves omitted legacy collections and removes orphan assets when owners disappear", async () => {
    const memo = await createMemo("旧内容"); await addKnowledgeAssets("memo", memo.id, [new File(["a"], "a.txt")]);
    const backup = await exportBackup(); delete backup.knowledgeAssets; delete backup.knowledgeMetadata; delete backup.knowledgeLinks; delete backup.knowledgeNotebooks; backup.version = 11;
    await importBackup(backup); expect(await fetchKnowledgeAssets("memo", memo.id)).toHaveLength(1);
    backup.memos = []; await importBackup(backup); expect(await fetchKnowledgeAssets("memo", memo.id)).toEqual([]);
  });
  it("rejects invalid attachment payloads before replacing existing data", async () => {
    const memo = await createMemo("保留"); const backup = await exportBackup();
    backup.knowledgeAssets = [{ id: "bad", owner_kind: "memo", owner_id: memo.id, name: "evil.html", mime: "text/html", size: 1, data_url: "data:text/html;base64,YQ==", created_at: "now" }];
    await expect(importBackup(backup)).rejects.toThrow(); expect(await fetchKnowledgeDocuments()).toHaveLength(1);
  });
  it("deletes incoming and outgoing links with their document", async () => {
    const a = await createMemo("A"), b = await createMemo("B"); await addKnowledgeLink("memo", a.id, "memo", b.id);
    await addKnowledgeLink("memo", b.id, "memo", a.id); expect(await fetchKnowledgeLinks("memo", a.id)).toHaveLength(1);
    await saveKnowledgeMetadata("memo", a.id, null, "测试"); await deleteKnowledgeDocument("memo", a.id);
    expect(await fetchKnowledgeLinks("memo", b.id)).toEqual([]); expect(await fetchKnowledgeMetadata("memo", a.id)).toBeNull();
    await expect(saveKnowledgeMetadata("memo", a.id, null, "测试")).rejects.toThrow();
    await expect(noteToMindMap(a.id, "已删除", "- 子主题")).rejects.toThrow();
    expect(await fetchKnowledgeDocuments()).toHaveLength(1);
  });
});
