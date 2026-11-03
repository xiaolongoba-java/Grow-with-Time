import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import { addKnowledgeAssets, addKnowledgeLink, fetchKnowledgeAssets, fetchKnowledgeDocuments, fetchKnowledgeLinks, fetchKnowledgeMetadata, fetchKnowledgeNotebooks, removeKnowledgeAsset, removeKnowledgeLink, saveKnowledgeMetadata, saveKnowledgeNotebook, type KnowledgeDocument } from "@/lib/db/knowledge";
import { KNOWLEDGE_CHANGED, SAFE_IMAGE_MIMES, knowledgeLabel, readKnowledgeTags } from "@/lib/knowledge";
import type { KnowledgeAsset, KnowledgeKind, KnowledgeLink, KnowledgeNotebook, KnowledgeTargetKind } from "@/types";
import { ImagePreview } from "./NoteMedia";
import { useAppStore } from "@/store/app";

export function useKnowledgeFiles(kind: KnowledgeKind, id: string | null, blocked = false) {
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false); const lock = useRef(false);
  const addFiles = async (files: File[]) => {
    if (!id || blocked || lock.current || !files.length) return;
    lock.current = true; setBusy(true); setError("");
    try { await addKnowledgeAssets(kind, id, files); useAppStore.getState().setToast("附件已保存，可在「整理与关联」中查看"); }
    catch (e) { setError(e instanceof Error ? e.message : "附件保存失败"); }
    finally { lock.current = false; setBusy(false); }
  };
  const onPasteCapture = (event: ClipboardEvent) => { const files = Array.from(event.clipboardData.files); if (files.length) { event.preventDefault(); event.stopPropagation(); void addFiles(files); } };
  const onDrop = (event: DragEvent) => { if (event.dataTransfer.files.length) { event.preventDefault(); event.stopPropagation(); void addFiles(Array.from(event.dataTransfer.files)); } };
  const onDragOver = (event: DragEvent) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); };
  return { addFiles, error, busy, onPasteCapture, onDrop, onDragOver };
}

function otherEnd(link: KnowledgeLink, kind: KnowledgeTargetKind, id: string) { return link.source_kind === kind && link.source_id === id ? { kind: link.target_kind, id: link.target_id } : { kind: link.source_kind, id: link.source_id }; }
export function KnowledgeRelations({ kind, id, title = "关联内容", taskText }: { kind: KnowledgeTargetKind; id: string; title?: string; taskText?: string }) {
  const [links, setLinks] = useState<KnowledgeLink[]>([]), [docs, setDocs] = useState<KnowledgeDocument[]>([]);
  const [query, setQuery] = useState(""), [picking, setPicking] = useState(false), [error, setError] = useState("");
  const [busy, setBusy] = useState(false); const lock = useRef(false);
  const tasks = useAppStore((s) => s.tasks);
  const projects = useAppStore((s) => s.projects) ?? [];
  const privacy = useAppStore((s) => s.settings.privacyMode);
  useEffect(() => {
    let alive = true;
    const refresh = () => { void Promise.all([fetchKnowledgeLinks(kind, id), fetchKnowledgeDocuments()]).then(([l, d]) => { if (alive) { setLinks(l); setDocs(d); } }).catch(() => { if (alive) setError("关联内容加载失败"); }); };
    refresh(); window.addEventListener(KNOWLEDGE_CHANGED, refresh); return () => { alive = false; window.removeEventListener(KNOWLEDGE_CHANGED, refresh); };
  }, [kind, id]);
  const perform = async (fn: () => Promise<void>) => { if (lock.current) return; lock.current = true; setBusy(true); setError(""); try { await fn(); } catch { setError("关联操作失败，请重试"); } finally { lock.current = false; setBusy(false); } };
  return <section className="sixu-relations"><div className="sixu-section-title">{title}<button type="button" disabled={busy || privacy} onClick={() => setPicking(!picking)}>＋ 关联</button></div>
    {!privacy && links.map((link) => { const target = otherEnd(link, kind, id); const doc = docs.find((d) => d.kind === target.kind && d.id === target.id), task = target.kind === "task" ? tasks.find((t) => t.id === target.id) : null, project=target.kind === "project" ? projects.find((p)=>p.id===target.id) : null; return <div className="sixu-link" key={link.id}><button type="button" disabled={!doc && !task && !project} onClick={() => { const store = useAppStore.getState(); if (target.kind === "task") store.selectTask(target.id); else store.openSearchTarget({ kind: target.kind, id: target.id }); }}>{task?.status === "completed" ? "✓ " : "↗ "}{doc?.title || task?.title || project?.name || "内容已删除"}<small>{doc ? knowledgeLabel[doc.subtype] : target.kind === "project" ? "项目" : "任务"}</small></button><button type="button" disabled={busy} aria-label="解除关联" onClick={() => void perform(() => removeKnowledgeLink(link.id))}>×</button></div>; })}
    {picking && !privacy && <div className="sixu-link-picker"><input aria-label="查找要关联的内容" placeholder="搜索笔记、图表或项目…" value={query} onChange={(e) => setQuery(e.target.value)} />{docs.filter((d) => !(d.kind === kind && d.id === id) && !links.some((l) => { const t = otherEnd(l, kind, id); return t.kind === d.kind && t.id === d.id; }) && (d.title + d.content).toLocaleLowerCase().includes(query.toLocaleLowerCase())).slice(0, 12).map((d) => <button type="button" disabled={busy} key={d.kind + d.id} onClick={() => void perform(async () => { await addKnowledgeLink(kind, id, d.kind, d.id); setPicking(false); })}>{knowledgeLabel[d.subtype]} · {d.title}</button>)}{projects.filter((p)=>!p.archived && !(kind==="project"&&p.id===id) && p.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()) && !links.some((l)=>{const t=otherEnd(l,kind,id);return t.kind==="project"&&t.id===p.id;})).slice(0,8).map((p)=><button type="button" key={p.id} disabled={busy} onClick={()=>void perform(async()=>{await addKnowledgeLink(kind,id,"project",p.id);setPicking(false);})}>项目 · {p.name}</button>)}</div>}
    {taskText?.trim() && !privacy && <button type="button" disabled={busy} onClick={() => void perform(async () => { const task = await useAppStore.getState().addTask({ title: taskText.trim().slice(0, 200) }); if (!task) throw new Error(); try { await addKnowledgeLink(kind, id, "task", task.id); } catch { setError("任务已创建，但来源关联保存失败；请在任务中查看，勿重复创建"); return; } useAppStore.getState().setToast("任务已创建，并关联来源"); })}>将「{taskText.slice(0, 22)}{taskText.length > 22 ? "…" : ""}」创建为任务</button>}
    {error && <p role="alert">{error}</p>}
  </section>;
}

export function KnowledgeTools({ kind, id, taskText, onInsertAsset }: { kind: KnowledgeKind; id: string; taskText?: string; onInsertAsset?: (asset:KnowledgeAsset)=>void }) {
  const [open, setOpen] = useState(false);
  return <details className="sixu-tools" onToggle={(e) => setOpen(e.currentTarget.open)}><summary>整理与关联 <span>笔记本 · 标签 · 附件</span></summary>{open && <KnowledgeDetails key={kind + id} kind={kind} id={id} taskText={taskText} onInsertAsset={onInsertAsset} />}</details>;
}
function KnowledgeDetails({ kind, id, taskText, onInsertAsset }: { kind: KnowledgeKind; id: string; taskText?: string; onInsertAsset?: (asset:KnowledgeAsset)=>void }) {
  const [books, setBooks] = useState<KnowledgeNotebook[]>([]), [assets, setAssets] = useState<KnowledgeAsset[]>([]);
  const [book, setBook] = useState(""), [tags, setTags] = useState(""), [error, setError] = useState(""), [ready, setReady] = useState(false), [busy, setBusy] = useState(false);
  const [preview,setPreview]=useState<{src:string;alt:string}|null>(null);
  const fileInput = useRef<HTMLInputElement>(null); const files = useKnowledgeFiles(kind, id);
  useEffect(() => { let alive = true; void fetchKnowledgeMetadata(kind, id).then((m) => { if (alive) { setBook(m?.notebook_id ?? ""); setTags(readKnowledgeTags(m?.tags_json).join(", ")); setReady(true); } }).catch(() => { if (alive) setError("分类加载失败，请收起后重试"); });
    const refresh = () => { void Promise.all([fetchKnowledgeNotebooks(), fetchKnowledgeAssets(kind, id)]).then(([b, a]) => { if (alive) { setBooks(b); setAssets(a); } }).catch(() => { if (alive) setError("附件或笔记本加载失败"); }); }; refresh(); window.addEventListener(KNOWLEDGE_CHANGED, refresh); return () => { alive = false; window.removeEventListener(KNOWLEDGE_CHANGED, refresh); };
  }, [kind, id]);
  const download = async (a: KnowledgeAsset) => { try { const path = await save({ defaultPath: a.name.replace(/[\\/:*?"<>|]/g, "-") }); if (path) await writeFile(path, Uint8Array.from(atob(a.data_url.split(",")[1]), (c) => c.charCodeAt(0))); } catch { setError("附件导出失败"); } };
  return <div className="sixu-details"><ImagePreview image={preview} onClose={()=>setPreview(null)}/>
    <div className="sixu-organize"><label>笔记本<select aria-label="所属笔记本" value={book} disabled={!ready || busy} onChange={(e) => setBook(e.target.value)}><option value="">未分类</option>{books.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label><button type="button" disabled={busy} onClick={() => { const name = window.prompt("新建笔记本"); if (name?.trim()) { setBusy(true); void saveKnowledgeNotebook(name).then(setBook).catch(() => setError("创建失败，名称可能已存在")).finally(() => setBusy(false)); } }}>＋</button><label>标签<input aria-label="内容标签" placeholder="用逗号分隔，如 工作, 灵感" value={tags} disabled={!ready || busy} onChange={(e) => setTags(e.target.value)} /></label><button type="button" disabled={!ready || busy} onClick={() => { setBusy(true); void saveKnowledgeMetadata(kind, id, book, tags).then(() => { setError(""); useAppStore.getState().setToast("分类已保存"); }).catch(() => setError("分类保存失败")).finally(() => setBusy(false)); }}>保存分类</button></div>
    <div className="sixu-section-title">附件 <small>单个 ≤ 10 MB · 随备份保存</small><button type="button" disabled={files.busy} onClick={() => fileInput.current?.click()}>＋ 添加附件</button></div><input hidden ref={fileInput} type="file" multiple onChange={(e) => { void files.addFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
    <div className="sixu-assets">{assets.map((a) => <div key={a.id} className="sixu-asset"><button type="button" onClick={() => SAFE_IMAGE_MIMES.has(a.mime) ? setPreview({src:a.data_url,alt:a.name}) : void download(a)} title={SAFE_IMAGE_MIMES.has(a.mime)?"查看图片":"另存为附件"}>{SAFE_IMAGE_MIMES.has(a.mime) ? <img src={a.data_url} alt={a.name} /> : <span className="sixu-file-icon">↧</span>}<span>{a.name}<small>{Math.max(1, Math.round(a.size / 1024))} KB</small></span></button>{SAFE_IMAGE_MIMES.has(a.mime)&&<><button type="button" onClick={()=>void download(a)}>另存</button>{onInsertAsset&&<button type="button" onClick={()=>onInsertAsset(a)}>插入正文</button>}</>}<button type="button" aria-label={"删除附件：" + a.name} onClick={() => { if (window.confirm("删除附件「" + a.name + "」？")) void removeKnowledgeAsset(a.id).catch((e) => setError(e instanceof Error?e.message:"删除失败")); }}>×</button></div>)}</div>
    {kind === "memo" && !assets.length && <p className="sixu-tip">在正文粘贴截图，或拖入文件，即可保存到当前内容。</p>}
    <KnowledgeRelations kind={kind} id={id} taskText={taskText} />
    {(error || files.error) && <p role="alert">{error || files.error}</p>}
  </div>;
}
