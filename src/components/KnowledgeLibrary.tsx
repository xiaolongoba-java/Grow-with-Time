import { useEffect, useRef, useState } from "react";
import { fetchKnowledgeDocuments, fetchKnowledgeNotebooks, removeKnowledgeNotebook, saveKnowledgeNotebook, type KnowledgeDocument } from "@/lib/db/knowledge";
import { KNOWLEDGE_CHANGED, KNOWLEDGE_OPEN, knowledgeExcerpt, knowledgeLabel } from "@/lib/knowledge";
import { useAppStore } from "@/store/app";
import type { KnowledgeNotebook } from "@/types";

export function KnowledgeLibraryButton({ beforeOpen }: { beforeOpen?: () => Promise<boolean> }) {
  return <button type="button" className="knowledge-library-button" onClick={() => { void (async () => { if (!beforeOpen || await beforeOpen()) window.dispatchEvent(new Event(KNOWLEDGE_OPEN)); })(); }}>资料库</button>;
}

export function KnowledgeLibrary() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [opened, setOpened] = useState(false);
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [notebooks, setNotebooks] = useState<KnowledgeNotebook[]>([]);
  const [notebook, setNotebook] = useState("all");
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState("");
  const [type, setType] = useState("all");
  const [error, setError] = useState("");
  const privacy = useAppStore((s) => s.settings.privacyMode);
  useEffect(() => { const show = () => setOpened(true); window.addEventListener(KNOWLEDGE_OPEN, show); return () => window.removeEventListener(KNOWLEDGE_OPEN, show); }, []);
  useEffect(() => {
    if (!opened) return;
    dialog.current?.showModal(); let alive = true;
    const refresh = () => { void Promise.all([fetchKnowledgeDocuments(), fetchKnowledgeNotebooks()]).then(([docs, books]) => { if (alive) { setDocuments(docs); setNotebooks(books); setError(""); } }).catch(() => { if (alive) setError("资料库加载失败，请关闭后重试"); }); };
    refresh(); window.addEventListener(KNOWLEDGE_CHANGED, refresh);
    return () => { alive = false; window.removeEventListener(KNOWLEDGE_CHANGED, refresh); };
  }, [opened]);
  const editBook = async (id?: string) => {
    const name = window.prompt(id ? "重命名笔记本" : "新建笔记本", notebooks.find((book) => book.id === id)?.name ?? "");
    if (!name?.trim()) return;
    try { const key = await saveKnowledgeNotebook(name, id); setNotebook(key); } catch { setError("保存失败，笔记本名称不能重复"); }
  };
  const deleteBook = async () => {
    if (!window.confirm("移除这个笔记本？其中内容会移到「未分类」，不会删除。")) return;
    try { await removeKnowledgeNotebook(notebook); setNotebook("all"); } catch { setError("移除笔记本失败"); }
  };
  const lower = query.trim().toLocaleLowerCase();
  const results = documents.filter((d) => (notebook === "all" || (notebook === "unfiled" ? !d.notebook_id : d.notebook_id === notebook)) && (!tag || d.tags.includes(tag)) && (type === "all" || d.subtype === type) && (!lower || (d.title + " " + d.content + " " + d.tags.join(" ") + " " + d.notebook_name).toLocaleLowerCase().includes(lower)));
  return <dialog ref={dialog} className="sixu-library" onClose={() => setOpened(false)} onClick={(e) => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
    <header><div><small>思序笔记</small><h2>资料库</h2></div><button type="button" onClick={() => dialog.current?.close()} aria-label="关闭资料库">×</button></header>
    {privacy ? <p>无痕模式已开启，资料库内容暂时隐藏。</p> : <>
      <div className="sixu-library-search"><input aria-label="搜索所有思序内容" placeholder="搜索笔记、标签、导图主题或流程节点…" value={query} onChange={(e) => setQuery(e.target.value)} /><select aria-label="内容类型" value={type} onChange={(e) => setType(e.target.value)}><option value="all">所有类型</option>{(["note", "memo", "mind-map", "flowchart"] as const).map((k) => <option key={k} value={k}>{knowledgeLabel[k]}</option>)}</select></div>
      {error && <p role="alert">{error}</p>}
      <div className="sixu-library-body"><aside><button type="button" aria-pressed={notebook === "all"} onClick={() => setNotebook("all")}>全部内容 <small>{documents.length}</small></button><button type="button" aria-pressed={notebook === "unfiled"} onClick={() => setNotebook("unfiled")}>未分类</button><div className="sixu-section-title">笔记本<button type="button" onClick={() => void editBook()} aria-label="新建笔记本">＋</button></div>{notebooks.map((book) => <button type="button" key={book.id} aria-pressed={notebook === book.id} onClick={() => setNotebook(book.id)}>{book.name}</button>)}{notebooks.some((book) => book.id === notebook) && <div className="sixu-book-actions"><button type="button" onClick={() => void editBook(notebook)}>重命名</button><button type="button" onClick={() => void deleteBook()}>移除</button></div>}<label>标签<select aria-label="筛选标签" value={tag} onChange={(e) => setTag(e.target.value)}><option value="">全部标签</option>{[...new Set(documents.flatMap((d) => d.tags))].sort().map((t) => <option key={t} value={t}>#{t}</option>)}</select></label></aside>
      <section aria-label="资料库搜索结果"><p className="sixu-result-count">{results.length} 项内容 · 包含已归档内容</p>{results.map((doc) => <button type="button" className="sixu-result" key={doc.kind + doc.id} onClick={() => {
        const store = useAppStore.getState(); store.openSearchTarget({ kind: doc.kind, id: doc.id, nodeId: lower ? doc.nodes.find((node) => node.text.toLocaleLowerCase().includes(lower))?.id : undefined });
        if (useAppStore.getState().searchTarget?.id === doc.id) dialog.current?.close();
      }}><span><small>{knowledgeLabel[doc.subtype]}{doc.archived ? " · 已归档" : ""}</small><time>{new Date(doc.updated_at).toLocaleDateString("zh-CN")}</time></span><strong>{doc.title || "未命名"}</strong><p>{knowledgeExcerpt(doc.content, lower) || "暂无正文"}</p><small>{[doc.notebook_name, ...doc.tags.map((t) => "#" + t)].filter(Boolean).join(" · ")}</small></button>)}{!results.length && <p className="sixu-library-empty">没有找到内容，试试其他关键词或分类。</p>}</section></div>
    </>}
  </dialog>;
}
