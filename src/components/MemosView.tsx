import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { save as saveFile } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import { AppIcon } from "@/components/AppIcon";
import { KnowledgeActions, KnowledgeHeader, useWritingExitGuard } from "@/components/KnowledgeHeader";
import { useAppStore } from "@/store/app";
import { createMemo, deleteMemo, fetchMemos, updateMemo } from "@/lib/db/memos";
import { richTextToOutline, richTextToPlainText, sanitizeRichText } from "@/lib/richText";
import type { Memo } from "@/types";

import { KnowledgeTools } from "./KnowledgeTools";
import { noteToMindMap } from "@/lib/knowledgeConversions";

import { noteBundle, noteHtml, notePdf, saveKnowledgeExport } from "@/lib/knowledgeExport";
import { KnowledgeTemplatePicker } from "./KnowledgeTemplatePicker";
import { NoteTasksDialog } from "./NoteTasksDialog";
import { createNoteTemplate } from "@/lib/db/knowledgeWorkflows";
import { ImagePreview, useNoteAssets } from "./NoteMedia";
import { addKnowledgeAssets, fetchKnowledgeAssets } from "@/lib/db/knowledge";
import { SAFE_IMAGE_MIMES } from "@/lib/knowledge";
import { NOTE_BLOCKS, blockMarkup, imageMarkup, insertNoteBlock, noteHeadings, renderRichNote, type NoteBlock } from "@/lib/noteContent";

function formatMemoTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return "今天 " + String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
  return (date.getMonth() + 1) + "月" + date.getDate() + "日";
}

function plainContent(memo: Memo): string {
  return memo.format === "richtext" ? richTextToPlainText(memo.content) : memo.content;
}
function memoPreview(memo: Memo): string {
  return plainContent(memo).replace(/\s+/g, " ").trim().slice(0, 80) || "暂无内容";
}

export function MemosView({ kind = "note" }: { kind?: Memo["kind"] } = {}) {
  const entity = kind === "note" ? "笔记" : "备忘录";
  const setToast = useAppStore((state) => state.setToast);
  const searchTarget = useAppStore((state) => state.searchTarget);
  const clearSearchTarget = useAppStore((state) => state.clearSearchTarget);
  const privacyMode = useAppStore((state) => state.settings.privacyMode);
  const [memos, setMemos] = useState<Memo[]>([]);
  const [keyword, setKeyword] = useState("");
  const [listMode, setListMode] = useState<"active" | "archived">("active");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [format, setFormat] = useState<Memo["format"]>("richtext");
  const [editing, setEditing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const allowSavedExit = useWritingExitGuard(dirty, pending);
  const editorRef = useRef<HTMLDivElement>(null);
  const markdownRef = useRef<HTMLTextAreaElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const { assets, error: mediaError } = useNoteAssets("memo", selectedId);
  const [taskDialog,setTaskDialog]=useState(false);
  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null);
  const [insertOpen, setInsertOpen] = useState(false), [insertIndex, setInsertIndex] = useState(0);
  const pictureInput = useRef<HTMLInputElement>(null);
  const savedRange = useRef<Range | null>(null), slashRange = useRef<Range | null>(null);
  const slashOffset = useRef<number | null>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const headings = useMemo(() => noteHeadings(content, format), [content, format]);
  const selected = memos.find((memo) => memo.id === selectedId) ?? null;

  const applyMemo = (memo: Memo | null) => {
    setSelectedId(memo?.id ?? null);
    setTitle(memo?.title ?? "");
    setContent(memo?.content ?? "");
    setFormat(memo?.format ?? "richtext");
    setDirty(false);
    setEditing(false); setInsertOpen(false); setPreview(null);
    savedRange.current = null; slashRange.current = null; slashOffset.current = null;
  };

  const refresh = async (preferId?: string | null, mode = listMode) => {
    const list = await fetchMemos({ archived: "all" });
    setMemos(list);
    const visible = list.filter((memo) => memo.kind === kind && Boolean(memo.archived) === (mode === "archived"));
    const next = visible.find((memo) => memo.id === preferId) ?? visible[0] ?? null;
    applyMemo(next);
    return next;
  };

  const perform = async (action: () => Promise<void>): Promise<boolean> => {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true); setError("");
    try { await action(); return true; }
    catch { setError("操作未完成，当前内容已保留，请重试。"); return false; }
    finally { pending.current = false; setBusy(false); }
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void fetchMemos({ archived: "all" }).then((list) => {
      if (cancelled) return;
      setMemos(list); setListMode("active");
      applyMemo(list.find((memo) => memo.kind === kind && !memo.archived) ?? null);
    }).catch(() => { if (!cancelled) setError("笔记加载失败，请重试。"); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [kind]);

  useEffect(() => {
    if (searchTarget?.kind !== "memo" || busy || loading) return;
    const memo = memos.find((item) => item.id === searchTarget.id);
    if (!memo) return;
    if (memo.kind !== kind) { useAppStore.getState().setNav(memo.kind === "note" ? "notes" : "memos"); return; }
    if (dirty && !window.confirm("当前笔记有未保存的修改，确定打开搜索结果吗？")) {
      clearSearchTarget(); return;
    }
    setListMode(memo.archived ? "archived" : "active"); setKeyword("");
    applyMemo(memo); clearSearchTarget();
  }, [searchTarget, memos, clearSearchTarget, dirty, busy, loading, kind]);

  useEffect(() => {
    if (editing && editorRef.current) editorRef.current.innerHTML = renderRichNote(content, assets, true);
  }, [editing, selectedId, privacyMode]);
  useEffect(() => {
    if (!editorRef.current) return;
    editorRef.current.querySelectorAll<HTMLImageElement>("img[data-asset-id]").forEach((img) => { const asset = assets.find((a) => a.id === img.dataset.assetId); if (asset && SAFE_IMAGE_MIMES.has(asset.mime)) img.src = asset.data_url; });
  }, [assets]);
  useEffect(() => {
    const editor = editorRef.current;
    if (!editing || !editor) return;
    const pastePlainText = (event: ClipboardEvent) => {
      event.preventDefault();
      document.execCommand("insertText", false, event.clipboardData?.getData("text/plain") ?? "");
    };
    editor.addEventListener("paste", pastePlainText);
    return () => editor.removeEventListener("paste", pastePlainText);
  }, [editing, selectedId, privacyMode]);

  const visibleMemos = useMemo(() => {
    const query = keyword.trim().toLocaleLowerCase();
    return memos.filter((memo) => memo.kind === kind && Boolean(memo.archived) === (listMode === "archived"))
      .filter((memo) => !query || (memo.title + " " + plainContent(memo)).toLocaleLowerCase().includes(query));
  }, [memos, keyword, listMode, kind]);
  const activeCount = memos.filter((memo) => memo.kind === kind && !memo.archived).length;
  const archivedCount = memos.filter((memo) => memo.kind === kind && memo.archived).length;
  const textLength = (format === "richtext" ? richTextToPlainText(content) : content).replace(/\s/g, "").length;

  const persistCurrent = async () => {
    if (!selected || !dirty) return;
    const safeContent = format === "richtext" ? sanitizeRichText(content) : content;
    const safeTitle = title.trim() || "无标题" + entity;
    await updateMemo(selected.id, { title: safeTitle, content: safeContent, format });
    setMemos((items) => items.map((item) => item.id === selected.id ? { ...item, title: safeTitle, content: safeContent, format, updated_at: new Date().toISOString() } : item));
    setTitle(safeTitle); setContent(safeContent); setDirty(false);
  };
  const leave = async () => {
    const saved = await perform(persistCurrent);
    if (saved) allowSavedExit();
    return saved;
  };
  const selectMemo = (memo: Memo) => perform(async () => {
    if (memo.id === selectedId) return;
    await persistCurrent(); applyMemo(memo);
  });
  const save = () => perform(async () => {
    await persistCurrent(); setEditing(false); setToast(entity + "已保存");
  });
  const createNew = (memoFormat: Memo["format"]) => perform(async () => {
    await persistCurrent();
    const memo = await createMemo("", "无标题" + entity, memoFormat, kind);
    setListMode("active"); setKeyword("");
    await refresh(memo.id, "active");
    setEditing(true);
  });
  const fromTemplate = (id:string) => perform(async()=>{await persistCurrent();const memo=await createNoteTemplate(id);setListMode("active");setKeyword("");await refresh(memo.id,"active");setEditing(true);});
  const switchList = (mode: "active" | "archived") => perform(async () => {
    await persistCurrent();
    await refresh(null, mode); setListMode(mode);
  });
  const pinSelected = () => perform(async () => {
    if (!selected) return;
    await persistCurrent();
    await updateMemo(selected.id, { pinned: selected.pinned ? 0 : 1 });
    await refresh(selected.id);
  });
  const archiveSelected = () => perform(async () => {
    if (!selected) return;
    await persistCurrent();
    await updateMemo(selected.id, { archived: selected.archived ? 0 : 1 });
    await refresh(null);
    setToast(selected.archived ? entity + "已恢复" : entity + "已归档");
  });
  const removeSelected = () => perform(async () => {
    if (!selected || !window.confirm("删除「" + (selected.title || "无标题" + entity) + "」？此操作无法撤销。")) return;
    await deleteMemo(selected.id); await refresh(null); setToast(entity + "已删除");
  });

  const insertMarkdown = (before: string, after = "", fallback = "文本") => {
    const textarea = markdownRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart, end = textarea.selectionEnd;
    const selectedText = content.slice(start, end) || fallback;
    setContent(content.slice(0, start) + before + selectedText + after + content.slice(end)); setDirty(true);
    requestAnimationFrame(() => { textarea.focus(); textarea.setSelectionRange(start + before.length, start + before.length + selectedText.length); });
  };
  const runCommand = (command: string, value?: string) => {
    if (command === "createLink" && value && !/^https?:\/\//i.test(value)) { setToast("仅支持 http/https 链接"); return; }
    editorRef.current?.focus();
    document.execCommand(command, false, value);
    setContent(editorRef.current?.innerHTML ?? ""); setDirty(true);
  };
  const rememberCaret = () => { const selection = window.getSelection(); if (selection?.rangeCount && editorRef.current?.contains(selection.anchorNode)) savedRange.current = selection.getRangeAt(0).cloneRange(); };
  const insertMarkup = (markup: string) => {
    if (format === "richtext" && editing && editorRef.current) {
      savedRange.current = insertNoteBlock(editorRef.current, markup, slashRange.current ?? savedRange.current);
      setContent(editorRef.current.innerHTML);
    } else if (format === "markdown") {
      const textarea = markdownRef.current; const start = slashOffset.current ?? (editing ? textarea?.selectionStart ?? content.length : content.length), end = editing ? textarea?.selectionEnd ?? start : start;
      setContent(content.slice(0, start) + markup + content.slice(end));
      requestAnimationFrame(() => { markdownRef.current?.focus(); markdownRef.current?.setSelectionRange(start + markup.length, start + markup.length); });
    } else setContent(content + markup);
    slashRange.current = null; slashOffset.current = null; setDirty(true); setEditing(true); setInsertOpen(false);
  };
  const addInlineFiles = (files: File[]) => perform(async () => {
    if (!selected || privacyMode || !files.length) return;
    rememberCaret(); const added = await addKnowledgeAssets("memo", selected.id, files);
    const images = added.filter((a) => SAFE_IMAGE_MIMES.has(a.mime));
    if (images.length) insertMarkup(images.map((a) => imageMarkup(a, format)).join("\n"));
    setToast(images.length ? "图片已插入正文，完成编辑后保存" : "附件已保存");
  });
  const insertBlock = (block: NoteBlock) => { if (block === "image") { pictureInput.current?.click(); setInsertOpen(false); } else insertMarkup(blockMarkup(block, format)); };
  const editorKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (insertOpen && ["ArrowDown","ArrowUp","Enter","Escape"].includes(event.key)) {
      event.preventDefault(); if (event.key === "Escape") { setInsertOpen(false); slashRange.current = null; slashOffset.current = null; }
      else if (event.key === "Enter") insertBlock(NOTE_BLOCKS[insertIndex].id);
      else setInsertIndex((i) => (i + (event.key === "ArrowDown" ? 1 : -1) + NOTE_BLOCKS.length) % NOTE_BLOCKS.length);
    }
  };
  const detectSlash = (event: KeyboardEvent<HTMLElement>) => {
    rememberCaret(); if (event.key !== "/" || event.nativeEvent.isComposing) return;
    if (format === "markdown") { const end = markdownRef.current?.selectionStart ?? 0; if (content[end - 1] !== "/") return; slashOffset.current = end - 1; }
    else { const range = savedRange.current; if (!range || range.startContainer.nodeType !== Node.TEXT_NODE || range.startOffset < 1 || range.startContainer.textContent?.[range.startOffset - 1] !== "/") return; slashRange.current = range.cloneRange(); slashRange.current.setStart(range.startContainer, range.startOffset - 1); }
    setInsertIndex(0); setInsertOpen(true);
  };
  const tableAction = (action: "row" | "column" | "remove-row" | "remove-column") => {
    const anchor = savedRange.current?.startContainer; const cell = (anchor instanceof Element ? anchor : anchor?.parentElement)?.closest("td,th") as HTMLTableCellElement | null;
    const table = cell?.closest("table"); if (!table || !cell || !editorRef.current?.contains(table)) { setToast("先将光标放入需要修改的表格"); return; }
    const row = cell.parentElement as HTMLTableRowElement, index = cell.cellIndex;
    if (action === "row") { if (table.rows.length >= 30) return; const next = table.insertRow(row.rowIndex + 1); for (let i = 0; i < row.cells.length; i++) next.insertCell().innerHTML = "<br>"; }
    if (action === "column") { if (row.cells.length >= 12) return; Array.from(table.rows).forEach((r) => { r.insertCell(index + 1).innerHTML = "<br>"; }); }
    if (action === "remove-row") { table.deleteRow(row.rowIndex); if (!table.rows.length) table.remove(); }
    if (action === "remove-column") { Array.from(table.rows).forEach((r) => { if (r.cells[index]) r.deleteCell(index); }); if (!row.cells.length) table.remove(); }
    setContent(editorRef.current.innerHTML); setDirty(true); savedRange.current = null;
  };
  const jumpToHeading = (heading: ReturnType<typeof noteHeadings>[number]) => {
    if (editing && format === "markdown" && markdownRef.current) { const el = markdownRef.current; el.focus(); el.setSelectionRange(heading.offset, heading.offset); el.scrollTop = content.slice(0,heading.offset).split("\n").length * parseFloat(getComputedStyle(el).lineHeight); }
    else paperRef.current?.querySelectorAll(".notes-prose h1,.notes-prose h2,.notes-prose h3,.notes-prose h4,.notes-prose h5,.notes-prose h6")[heading.index]?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const importNote = (file?: File) => perform(async () => {
    if (!file) return;
    if (file.size > 5_000_000) { setToast("单篇笔记不能超过 5 MB"); return; }
    await persistCurrent();
    const imported = await createMemo(await file.text(), file.name.replace(/\.(md|markdown|txt)$/i, ""), "markdown", kind);
    setListMode("active"); setKeyword("");
    await refresh(imported.id, "active"); setToast("笔记已导入");
    if (importRef.current) importRef.current.value = "";
  });
  const generateMap = async () => {
    let target: string | undefined;
    const saved = await perform(async () => { if (!selected) return; await persistCurrent(); const map = await noteToMindMap(selected.id, title, format === "richtext" ? richTextToOutline(content) : content); target = map.id; });
    if (saved && target) { allowSavedExit(); useAppStore.getState().openSearchTarget({ kind: "mind-map", id: target }); }
  };
  const exportPackage = (format: "html" | "zip" | "pdf") => perform(async () => {
    if (!selected) return; await persistCurrent(); const memo = { ...selected, title, content: selected.format === "richtext" ? sanitizeRichText(content) : content };
    const exportAssets=await fetchKnowledgeAssets("memo",selected.id);
    const saved = await saveKnowledgeExport(title, format, () => format === "zip" ? noteBundle(memo,exportAssets) : format === "pdf" ? notePdf(memo,exportAssets) : noteHtml(memo,exportAssets).then((html) => new TextEncoder().encode(html))); if(saved) setToast("笔记已导出");
  });
  const exportNote = () => perform(async () => {
    if (!selected) return;
    await persistCurrent();
    const extension = format === "richtext" ? "html" : "md";
    const path = await saveFile({ defaultPath: (title.trim() || "无标题笔记").replace(/[\\/:*?"<>|]/g, "-") + "." + extension, filters: [{ name: extension === "html" ? "HTML 笔记" : "Markdown 笔记", extensions: [extension] }] });
    if (!path) return;
    await writeTextFile(path, format === "richtext" ? sanitizeRichText(content) : content);
    setToast("笔记已导出");
  });

  return <main className={"notes-workbench knowledge-workbench" + (libraryOpen ? "" : " library-hidden")} aria-label="笔记工作台"
    onPasteCapture={(event) => { const files = Array.from(event.clipboardData.files); if (files.length && selected) { event.preventDefault(); event.stopPropagation(); void addInlineFiles(files); } }} onDrop={(event) => { if (event.dataTransfer.files.length && selected) { event.preventDefault(); event.stopPropagation(); void addInlineFiles(Array.from(event.dataTransfer.files)); } }} onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
    onKeyDown={(event) => { if (event.key.toLowerCase() === "s" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void save(); } }}>
    {mediaError && <p role="alert">{mediaError}</p>}<KnowledgeHeader active={kind === "note" ? "notes" : "memos"} beforeNavigate={leave} disabled={busy} />
    {error && <div className="knowledge-error" role="alert">{error}<button type="button" disabled={busy} onClick={() => void perform(async () => { await persistCurrent(); await refresh(selectedId); })}>重试</button><button type="button" onClick={() => setError("")}>关闭</button></div>}
    {privacyMode ? <div className="knowledge-empty"><AppIcon name="memo" size={30} /><strong>无痕模式已开启</strong><span>笔记内容暂时隐藏</span></div> : <div className="notes-layout">
      {libraryOpen && <aside className="notes-library" aria-label="笔记目录">
        <div className="notes-library-title"><div><h1>{entity}</h1><span>记录，慢慢成篇。</span></div><button type="button" className="knowledge-icon-button" title="收起目录" aria-label="收起笔记目录" onClick={() => setLibraryOpen(false)}><AppIcon name="panel" size={18} /></button></div>
        <div className="notes-create"><button type="button" className="knowledge-primary" disabled={busy} onClick={() => void createNew("richtext")}><AppIcon name="edit" size={15} />新建笔记</button><KnowledgeActions label="其他新建方式"><button type="button" disabled={busy} onClick={() => void createNew("markdown")}>新建 Markdown</button><button type="button" disabled={busy} onClick={() => importRef.current?.click()}>导入 Markdown / TXT</button></KnowledgeActions></div><KnowledgeTemplatePicker kind="note" disabled={busy} onChoose={fromTemplate}/>
        <label className="knowledge-search"><AppIcon name="search" size={15} /><input aria-label="搜索笔记" placeholder="搜索笔记内容…" value={keyword} onChange={(event) => setKeyword(event.target.value)} /></label>
        <div className="notes-library-tabs" aria-label="笔记分类"><button type="button" disabled={busy} aria-pressed={listMode === "active"} onClick={() => void switchList("active")}>全部 <span>{activeCount}</span></button><button type="button" disabled={busy} aria-pressed={listMode === "archived"} onClick={() => void switchList("archived")}>归档 <span>{archivedCount}</span></button></div>
        <div className="notes-document-list">{visibleMemos.map((memo) => <button key={memo.id} type="button" disabled={busy} className={"notes-document-item" + (selectedId === memo.id ? " is-selected" : "")} aria-current={selectedId === memo.id ? "true" : undefined} onClick={() => void selectMemo(memo)}>
          <span className="notes-document-title">{memo.pinned ? <AppIcon name="pin" size={13} /> : <AppIcon name="memo" size={14} />}<strong>{memo.title || "无标题笔记"}</strong></span>
          <span className="notes-document-preview">{memoPreview(memo)}</span>
          <span className="notes-document-meta"><time>{formatMemoTime(memo.updated_at)}</time>{memo.format === "markdown" && <span>MD</span>}</span>
        </button>)}
        {!visibleMemos.length && <div className="notes-list-empty">{loading ? "正在加载…" : keyword ? "没有找到相关笔记" : listMode === "archived" ? "归档的笔记会放在这里" : "新建一篇，开始记录"}</div>}</div>
        <div className="notes-library-foot"><AppIcon name="memo" size={13} /><span>{activeCount + archivedCount} 篇笔记 · 保存在此设备</span></div>
      </aside>}
      <section className="notes-desk" aria-label="文稿">
        <div className="notes-document-bar">
          <div>{!libraryOpen && <button type="button" className="knowledge-icon-button" title="展开目录" aria-label="展开笔记目录" onClick={() => setLibraryOpen(true)}><AppIcon name="panel" size={18} /></button>}<span className="notes-breadcrumb">{listMode === "archived" ? "已归档" : "我的笔记"}<span>/</span>{selected ? (editing ? "编辑" : "阅读") : "文稿"}</span></div>
          {selected && <div className="notes-document-actions"><details className="notes-outline"><summary>目录 {headings.length || ""}</summary><nav aria-label="文章目录">{headings.map((h) => <button type="button" key={h.index} style={{ paddingLeft: 12 + (h.level - 1) * 10 }} onClick={(e) => { jumpToHeading(h); e.currentTarget.closest("details")?.removeAttribute("open"); }}>{h.text}</button>)}{!headings.length && <p>添加章节标题后显示目录</p>}</nav></details><span className={"notes-save-state" + (dirty ? " is-dirty" : "")} role="status">{busy ? "处理中…" : dirty ? "待保存" : "已保存"}</span>{editing ? <><button type="button" className="knowledge-quiet" disabled={busy} onClick={() => applyMemo(selected)}>取消</button><button type="button" className="knowledge-primary" disabled={busy} onClick={() => void save()}>完成</button></> : <button type="button" className="knowledge-primary" disabled={busy} onClick={() => setEditing(true)}><AppIcon name="edit" size={14} />编辑</button>}
          <KnowledgeActions><button type="button" disabled={busy} onClick={()=>setTaskDialog(true)}>待办转任务</button><button type="button" disabled={busy} onClick={() => void generateMap()}>大纲生成思维导图</button><button type="button" disabled={busy} onClick={() => void pinSelected()}>{selected.pinned ? "取消置顶" : "置顶笔记"}</button><button type="button" disabled={busy} onClick={() => void exportNote()}>导出原文</button><button type="button" disabled={busy} onClick={() => void exportPackage("html")}>导出 HTML（含图片）</button><button type="button" disabled={busy} onClick={() => void exportPackage("pdf")}>导出 PDF</button><button type="button" disabled={busy} onClick={() => void exportPackage("zip")}>打包笔记与附件</button><button type="button" disabled={busy} onClick={() => void archiveSelected()}>{selected.archived ? "恢复笔记" : "归档笔记"}</button><button type="button" className="danger" disabled={busy} onClick={() => void removeSelected()}>删除笔记</button></KnowledgeActions></div>}
        </div>
        {selected ? <>
          {editing && <div className="notes-format-bar" aria-label={format === "richtext" ? "富文本格式工具" : "Markdown 快捷工具"} onMouseDown={(event) => event.preventDefault()}>
            <button type="button" disabled={busy} aria-expanded={insertOpen} onClick={() => { slashRange.current = null; slashOffset.current = null; setInsertIndex(0); setInsertOpen(!insertOpen); }}>＋ 插入</button>
            {format === "richtext" ? <>
              <button type="button" disabled={busy} onClick={() => runCommand("formatBlock", "p")}>正文</button><button type="button" disabled={busy} title="二级标题" onClick={() => runCommand("formatBlock", "h2")}>H2</button><button type="button" disabled={busy} title="三级标题" onClick={() => runCommand("formatBlock", "h3")}>H3</button><i />
              <button type="button" disabled={busy} aria-label="粗体" onClick={() => runCommand("bold")}><b>B</b></button><button type="button" disabled={busy} aria-label="斜体" onClick={() => runCommand("italic")}><em>I</em></button><button type="button" disabled={busy} title="引用" onClick={() => runCommand("formatBlock", "blockquote")}>❝</button><button type="button" disabled={busy} onClick={() => runCommand("insertUnorderedList")}>• 列表</button><button type="button" disabled={busy} onClick={() => runCommand("insertOrderedList")}>1. 列表</button><button type="button" disabled={busy} onClick={() => { const url = window.prompt("链接地址", "https://"); if (url) runCommand("createLink", url); }}>链接</button>
            </> : <>
              <span className="notes-format-label">Markdown</span><button type="button" disabled={busy} onClick={() => insertMarkdown("## ", "", "标题")}>H2</button><button type="button" disabled={busy} onClick={() => insertMarkdown("### ", "", "标题")}>H3</button><i /><button type="button" disabled={busy} aria-label="粗体" onClick={() => insertMarkdown("**", "**")}><b>B</b></button><button type="button" disabled={busy} aria-label="斜体" onClick={() => insertMarkdown("*", "*")}><em>I</em></button><button type="button" disabled={busy} title="引用" onClick={() => insertMarkdown("> ", "", "引用")}>❝</button><button type="button" disabled={busy} onClick={() => insertMarkdown("- ", "", "列表项")}>• 列表</button><button type="button" disabled={busy} onClick={() => insertMarkdown("- [ ] ", "", "待办")}>☐ 待办</button><button type="button" disabled={busy} onClick={() => insertMarkdown("[", "](https://)", "链接文字")}>链接</button>
            </>}
            {format === "richtext" && content.includes("<table") && <details className="notes-table-actions"><summary>表格操作</summary><div>{([['row','添加行'],['column','添加列'],['remove-row','删除行'],['remove-column','删除列']] as const).map(([id,label]) => <button type="button" key={id} onClick={() => tableAction(id)}>{label}</button>)}</div></details>}
          </div>}
          {insertOpen && editing && <div className="notes-insert-menu" role="listbox" aria-label="插入内容">{NOTE_BLOCKS.map((block,i) => <button type="button" role="option" aria-selected={insertIndex === i} key={block.id} onMouseDown={(e) => e.preventDefault()} onClick={() => insertBlock(block.id)}><strong>{block.label}</strong><span>{block.hint}</span></button>)}<small>↑↓ 选择 · Enter 插入 · Esc 关闭</small></div>}
          <div className="notes-paper-scroll" key={selected.id}>
            <div className="notes-paper" ref={paperRef}>
              <KnowledgeTools key={selected.id} kind="memo" id={selected.id} taskText={title} onInsertAsset={(a)=>insertMarkup(imageMarkup(a,format))} /><div className="notes-paper-meta"><span>{format === "richtext" ? "文档" : "Markdown"}</span><time>更新于 {formatMemoTime(selected.updated_at)}</time>{selected.pinned === 1 && <AppIcon name="pin" size={13} />}</div>
              {editing ? <input className="notes-title-input" aria-label="笔记标题" value={title} disabled={busy} onChange={(event) => { setTitle(event.target.value); setDirty(true); }} placeholder="给这篇笔记起个名字" /> : <h1 className="notes-paper-title">{title || "无标题笔记"}</h1>}
              {editing ? format === "richtext" ? <div ref={editorRef} className="notes-prose notes-rich-input" role="textbox" aria-label="笔记正文" aria-multiline="true" contentEditable={!busy} onKeyDown={editorKey} onKeyUp={detectSlash} onMouseUp={rememberCaret} onClick={(event) => { const box = event.target; if (box instanceof HTMLInputElement && box.type === "checkbox") { box.toggleAttribute("checked", box.checked); setContent(event.currentTarget.innerHTML); setDirty(true); } }} suppressContentEditableWarning data-placeholder="从这里开始写下你的想法…" onInput={(event) => { setContent(event.currentTarget.innerHTML); setDirty(true); }} /> : <textarea ref={markdownRef} className="notes-markdown-input" aria-label="Markdown 正文" onKeyDown={editorKey} onKeyUp={detectSlash} value={content} readOnly={busy} onChange={(event) => { setContent(event.target.value); setDirty(true); }} placeholder="使用 Markdown 开始记录…" /> : <article className="notes-prose" onClick={(event) => { if (event.target instanceof HTMLImageElement) setPreview({ src: event.target.src, alt: event.target.alt }); }}>
                {content.trim() ? format === "richtext" ? <div dangerouslySetInnerHTML={{ __html: renderRichNote(content, assets) }} /> : <ReactMarkdown remarkPlugins={[remarkGfm]} urlTransform={(url) => url.startsWith("sixu-asset:") ? url : defaultUrlTransform(url)} components={{ img: ({ src, alt }) => { const a = assets.find((a) => "sixu-asset:" + a.id === src && SAFE_IMAGE_MIMES.has(a.mime)); return a ? <img src={a.data_url} alt={alt || a.name} /> : <span className="notes-image-missing">{alt || "图片"} · 外部图片请下载后插入</span>; }, a: ({ children, ...props }) => <a {...props} target="_blank" rel="noreferrer">{children}</a> }}>{content}</ReactMarkdown> : <button className="notes-start-writing" type="button" onClick={() => setEditing(true)}>这页还空着，点击开始写作 →</button>}
              </article>}
            </div>
          </div>
          <footer className="notes-status"><span>{textLength.toLocaleString()} 字<span className="notes-status-divider">·</span>{format === "richtext" ? "富文本" : "Markdown"}</span><span>{editing ? "Ctrl + S 保存 · 切换页面时保存修改" : "留一点空间，给自己的想法。"}</span></footer>
        </> : <div className="knowledge-empty"><span className="notes-empty-icon"><AppIcon name="memo" size={32} /></span><strong>{loading ? "正在打开笔记…" : listMode === "archived" ? "还没有归档笔记" : "从一张空白页开始"}</strong><span>{listMode === "archived" ? "暂时收起的内容，随时可以找回。" : "把零散的想法，写成值得留下的内容。"}</span>{!loading && listMode === "active" && <button type="button" className="knowledge-primary" disabled={busy} onClick={() => void createNew("richtext")}>新建第一篇笔记</button>}</div>}
      </section>
    </div>}
    {taskDialog&&selected&&<NoteTasksDialog memo={{...selected,title,content,format}} beforeCreate={leave} onClose={()=>setTaskDialog(false)}/>}<ImagePreview image={preview} onClose={() => setPreview(null)} /><input hidden ref={pictureInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple onChange={(e) => { void addInlineFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
    <input ref={importRef} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" hidden onChange={(event) => void importNote(event.target.files?.[0])} />
  </main>;
}
