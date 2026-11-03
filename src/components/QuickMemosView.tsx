import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AppIcon } from "@/components/AppIcon";
import { KnowledgeActions, KnowledgeHeader, useWritingExitGuard } from "@/components/KnowledgeHeader";
import { createMemo, deleteMemo, fetchMemos, updateMemo } from "@/lib/db/memos";
import { richTextToPlainText, sanitizeRichText } from "@/lib/richText";
import { useAppStore } from "@/store/app";
import type { Memo } from "@/types";

import { KnowledgeTools, useKnowledgeFiles } from "./KnowledgeTools";

function plainContent(memo: Memo): string {
  return memo.format === "richtext" ? richTextToPlainText(memo.content) : memo.content;
}
function memoTitle(content: string): string {
  return content.split(/\r?\n/).find((line) => line.trim())?.trim().slice(0, 40) || "无标题备忘";
}
function memoTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(date);
}

export function QuickMemosView() {
  const setToast = useAppStore((state) => state.setToast);
  const setNav = useAppStore((state) => state.setNav);
  const searchTarget = useAppStore((state) => state.searchTarget);
  const clearSearchTarget = useAppStore((state) => state.clearSearchTarget);
  const privacyMode = useAppStore((state) => state.settings.privacyMode);
  const [items, setItems] = useState<Memo[]>([]);
  const [draft, setDraft] = useState("");
  const [keyword, setKeyword] = useState("");
  const [filter, setFilter] = useState<"recent" | "pinned" | "archived">("recent");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const richEditorRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const boardScroll = useRef(0);
  const returnFocusId = useRef<string | null>(null);
  const selected = items.find((item) => item.id === editingId) ?? null;
  const files = useKnowledgeFiles("memo", editingId, busy || privacyMode);
  const editChanged = Boolean(selected && editDraft !== selected.content);
  const allowSavedExit = useWritingExitGuard(editChanged || Boolean(draft.trim()), pending);

  const refresh = async () => setItems(await fetchMemos({ archived: "all" }));
  useEffect(() => { void refresh().catch(() => setError("备忘录加载失败，请重试")).finally(() => setLoading(false)); }, []);
  useEffect(() => {
    if (searchTarget?.kind !== "memo" || !items.length || busy) return;
    const target = items.find((item) => item.id === searchTarget.id);
    if (!target) return;
    if (target.kind === "note") { setNav("notes"); return; }
    if (editChanged && !window.confirm("当前备忘录有未保存的修改，确定打开搜索结果吗？")) { clearSearchTarget(); return; }
    setFilter(target.archived ? "archived" : "recent"); setKeyword("");
    setEditingId(target.id); setEditDraft(target.content); clearSearchTarget();
  }, [searchTarget, items, clearSearchTarget, setNav, busy, editChanged]);
  useEffect(() => {
    if (richEditorRef.current && selected?.format === "richtext") richEditorRef.current.innerHTML = sanitizeRichText(selected.content);
  }, [editingId, privacyMode]);
  useEffect(() => {
    if (!editingId && boardRef.current) {
      boardRef.current.scrollTop = boardScroll.current;
      if (returnFocusId.current) document.getElementById("quick-memo-" + returnFocusId.current)?.focus({ preventScroll: true });
    }
  }, [editingId]);

  const memos = useMemo(() => items.filter((item) => item.kind === "memo"), [items]);
  const visible = useMemo(() => {
    const query = keyword.trim().toLocaleLowerCase();
    return memos.filter((item) => Boolean(item.archived) === (filter === "archived") && (filter !== "pinned" || item.pinned) && (!query || (item.title + " " + plainContent(item)).toLocaleLowerCase().includes(query)));
  }, [memos, filter, keyword]);
  const activeCount = memos.filter((item) => !item.archived).length;
  const pinnedCount = memos.filter((item) => !item.archived && item.pinned).length;
  const archivedCount = memos.length - activeCount;
  const characterCount = (selected?.format === "richtext" ? richTextToPlainText(editDraft) : editDraft).replace(/\s/g, "").length;

  const perform = async (action: () => Promise<void>) => {
    if (pending.current) return false;
    pending.current = true; setBusy(true); setError("");
    try { await action(); return true; }
    catch (error) { setError(error instanceof Error && error.message === "备忘录内容不能为空" ? error.message : "操作未完成，输入的内容仍然保留，请重试。"); return false; }
    finally { pending.current = false; setBusy(false); }
  };
  const persistDraft = async () => {
    const content = draft.trim();
    if (!content) return;
    await createMemo(content, memoTitle(content), "markdown", "memo");
    setDraft("");
  };
  const persistEdit = async () => {
    if (!selected || !editChanged) return;
    const content = selected.format === "richtext" ? sanitizeRichText(editDraft) : editDraft.trim();
    const plain = selected.format === "richtext" ? richTextToPlainText(content) : content;
    if (!plain.trim()) throw new Error("备忘录内容不能为空");
    await updateMemo(selected.id, { title: memoTitle(plain), content, format: selected.format });
    setItems((current) => current.map((item) => item.id === selected.id ? { ...item, title: memoTitle(plain), content, updated_at: new Date().toISOString() } : item));
    setEditDraft(content);
  };
  const leave = async () => {
    const saved = await perform(async () => { await persistEdit(); await persistDraft(); });
    if (saved) allowSavedExit();
    return saved;
  };
  const create = () => perform(async () => {
    if (!draft.trim()) return;
    await persistDraft(); setFilter("recent"); setKeyword("");
    await refresh(); composerRef.current?.focus(); setToast("备忘录已保存");
  });
  const onDraftKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) { event.preventDefault(); void create(); }
  };
  const beginEdit = (item: Memo) => {
    boardScroll.current = boardRef.current?.scrollTop ?? 0;
    returnFocusId.current = item.id;
    setEditingId(item.id); setEditDraft(item.content); setError("");
  };
  const returnToBoard = () => { setEditingId(null); setEditDraft(""); };
  const saveEdit = () => perform(async () => {
    await persistEdit(); returnToBoard(); setToast("备忘录已保存");
  });
  const changeState = (item: Memo, patch: { pinned?: number; archived?: number }) => perform(async () => {
    await persistEdit(); await updateMemo(item.id, patch); await refresh();
    if (patch.archived !== undefined) returnToBoard();
  });
  const convertToNote = async (item: Memo) => {
    const saved = await perform(async () => { await persistEdit(); await persistDraft(); await updateMemo(item.id, { kind: "note" }); await refresh(); });
    if (saved) { allowSavedExit(); setToast("已整理成笔记"); useAppStore.getState().openSearchTarget({ kind: "memo", id: item.id }); }
  };
  const remove = (item: Memo) => perform(async () => {
    if (!window.confirm("删除「" + item.title + "」？此操作无法撤销。")) return;
    await deleteMemo(item.id); returnToBoard(); await refresh(); setToast("备忘录已删除");
  });

  return <main className="memo-board-workbench knowledge-workbench" aria-label="备忘录工作台">
    <KnowledgeHeader active="memos" beforeNavigate={leave} disabled={busy} />
    {error && <div className="knowledge-error" role="alert">{error}<button type="button" disabled={busy} onClick={() => void perform(refresh)}>重新加载列表</button><button type="button" onClick={() => setError("")}>关闭</button></div>}
    {privacyMode ? <div className="knowledge-empty"><AppIcon name="memo" size={30} /><strong>无痕模式已开启</strong><span>备忘录内容暂时隐藏</span></div> : selected ? <section className="memo-focus" aria-label="备忘录编辑页" onPasteCapture={files.onPasteCapture} onDrop={files.onDrop} onDragOver={files.onDragOver}>
      <div className="memo-focus-toolbar"><button type="button" className="knowledge-quiet" disabled={busy} onClick={() => void saveEdit()}>← 全部备忘录</button><div><span className="notes-save-state" role="status">{busy ? "处理中…" : editChanged ? "待保存" : "已保存"}</span><button type="button" className="knowledge-primary" disabled={busy} onClick={() => void saveEdit()}>完成</button><KnowledgeActions>
        <button type="button" disabled={busy} onClick={() => void changeState(selected, { pinned: selected.pinned ? 0 : 1 })}>{selected.pinned ? "取消置顶" : "置顶备忘录"}</button>
        <button type="button" disabled={busy} onClick={() => void convertToNote(selected)}>整理成笔记 ↗</button>
        <button type="button" disabled={busy} onClick={() => void changeState(selected, { archived: selected.archived ? 0 : 1 })}>{selected.archived ? "恢复备忘录" : "归档备忘录"}</button>
        {editChanged && <button type="button" disabled={busy} onClick={returnToBoard}>放弃本次修改</button>}
        <button type="button" className="danger" disabled={busy} onClick={() => void remove(selected)}>删除备忘录</button>
      </KnowledgeActions></div></div>
      <div className="memo-focus-scroll"><div className="memo-focus-paper">
        {files.error && <p role="alert">{files.error}</p>}<KnowledgeTools key={selected.id} kind="memo" id={selected.id} taskText={plainContent(selected).split(/\r?\n/)[0]} /><div className="memo-focus-paper-heading"><span><AppIcon name="edit" size={17} />随手记</span><time>{memoTime(selected.created_at)}</time>{selected.pinned === 1 && <AppIcon name="pin" size={14} />}</div>
        {selected.format === "richtext" ? <div ref={richEditorRef} className="memo-focus-input notes-prose" contentEditable={!busy} suppressContentEditableWarning role="textbox" aria-label="编辑备忘录" aria-multiline="true" onPaste={(event) => { event.preventDefault(); document.execCommand("insertText", false, event.clipboardData.getData("text/plain")); }} onInput={(event) => setEditDraft(event.currentTarget.innerHTML)} onKeyDown={(event) => { if (event.key.toLowerCase() === "s" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void saveEdit(); } }} /> : <textarea className="memo-focus-input" value={editDraft} readOnly={busy} onChange={(event) => setEditDraft(event.target.value)} aria-label="编辑备忘录" placeholder="记下此刻的想法…" autoFocus onKeyDown={(event) => { if ((event.key.toLowerCase() === "s" || event.key === "Enter") && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) { event.preventDefault(); void saveEdit(); } }} />}
        <div className="memo-focus-paper-footer"><span>{characterCount} 字</span><span>Ctrl + S 保存</span></div>
      </div><p className="memo-focus-hint">值得展开的想法，可以在「更多」里整理成笔记。</p></div>
    </section> : <div className="memo-board-scroll" ref={boardRef}>
      <div className="memo-board-container">
        <header className="memo-board-heading"><div><span className="memo-board-kicker">留住一闪而过的想法</span><h1>备忘录<span>随手记，不必成篇。</span></h1></div><span className="memo-board-date">{new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "long" }).format(new Date())}</span></header>
        <section className="memo-capture" aria-label="快速记录">
          <div className="memo-capture-mark"><AppIcon name="edit" size={20} /></div>
          <textarea ref={composerRef} value={draft} readOnly={busy} onChange={(event) => setDraft(event.target.value)} onKeyDown={onDraftKeyDown} placeholder="有什么想记下的？" aria-label="备忘录内容" />
          <div className="memo-capture-footer"><span>不需要标题，直接写下来<span className="memo-capture-shortcut"> · Ctrl + Enter 保存</span></span><button type="button" className="knowledge-primary" disabled={!draft.trim() || busy} onClick={() => void create()}>{busy ? "保存中…" : "记下来"}<span aria-hidden="true">↵</span></button></div>
        </section>
        <div className="memo-board-controls"><div className="memo-board-filters" aria-label="备忘录分类">
          <button type="button" aria-pressed={filter === "recent"} onClick={() => setFilter("recent")}>全部<span>{activeCount}</span></button>
          <button type="button" aria-pressed={filter === "pinned"} onClick={() => setFilter("pinned")}>置顶<span>{pinnedCount}</span></button>
          <button type="button" aria-pressed={filter === "archived"} onClick={() => setFilter("archived")}>归档<span>{archivedCount}</span></button>
        </div><label className="knowledge-search"><AppIcon name="search" size={15} /><input value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder="搜索备忘录…" aria-label="搜索备忘录" /></label></div>
        <div className="memo-board-grid">{visible.map((item) => <button type="button" className={"memo-board-card" + (item.pinned ? " is-pinned" : "")} id={"quick-memo-" + item.id} key={item.id} onClick={() => beginEdit(item)} aria-label={"打开备忘录：" + item.title}>
          <span className="memo-board-card-meta"><time>{memoTime(item.updated_at)}</time>{Boolean(item.pinned) && <span><AppIcon name="pin" size={12} />置顶</span>}</span>
          <span className="memo-board-card-text">{plainContent(item)}</span>
          <span className="memo-board-card-foot"><span>{item.archived ? "已归档" : "随手记"}</span><span>打开 <span aria-hidden="true">↗</span></span></span>
        </button>)}
        {!visible.length && <div className="memo-board-empty"><AppIcon name={filter === "archived" ? "archive" : "edit"} size={30} /><strong>{loading ? "正在加载…" : keyword ? "没有找到相关备忘录" : filter === "archived" ? "这里收好暂时不用的记录" : filter === "pinned" ? "把常用的记录放在手边" : "想法来了，就记在这里"}</strong><p>{keyword ? "换个关键词再试试" : filter === "archived" ? "打开备忘录，在更多操作中归档。" : filter === "pinned" ? "打开一条备忘录，在更多操作中置顶。" : "写一句话，或列几件小事，都可以。"}</p></div>}
        </div>
        {visible.length > 0 && <p className="memo-board-bottom">共 {visible.length} 条 · 点击卡片，打开独立编辑页</p>}
      </div>
    </div>}
  </main>;
}
