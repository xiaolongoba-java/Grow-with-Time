import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import type { MindMap, MindNode } from "@/types";
import { createMindMap, deleteMindMap, fetchMindMaps, updateMindMap } from "@/lib/db/mindMaps";
import { addMindChild, addMindSibling, findMindNode, layoutMindMap, mindConnector, mindMapSvg, mindOutline, parseMindNode, removeMindBranch, renameMindNode } from "@/lib/mindMap";
import { useAppStore } from "@/store/app";

import { KnowledgeTools } from "./KnowledgeTools";
import { KnowledgeLibraryButton } from "./KnowledgeLibrary";
import { DiagramHistory, copyMindBranches, pasteMindBranches } from "@/lib/diagramEditing";
import { mindMapToNote } from "@/lib/knowledgeConversions";
import { DIAGRAM_THEMES, unfoldMindPath, updateMindStyle } from "@/lib/diagramLayout";
import { diagramBytes, saveKnowledgeExport } from "@/lib/knowledgeExport";
import { KnowledgeTemplatePicker } from "./KnowledgeTemplatePicker";
import { templateMindMap } from "@/lib/knowledgeTemplates";
import { MindAppearancePicker } from "./MindAppearancePicker";
import { MIND_LAYOUTS, mindBranchVisual, mindMetrics, mindNodeCss } from "@/lib/mindAppearance";
let copiedBranches: MindNode[] = [];

export function MindMapsView() {
  const setToast = useAppStore((state) => state.setToast);
  const privacyMode = useAppStore((state) => state.settings.privacyMode);
  const setNav = useAppStore((state) => state.setNav);
  const [maps, setMaps] = useState<MindMap[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [root, setRoot] = useState<MindNode | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [inspectorDraft, setInspectorDraft] = useState("");
  const [keyword, setKeyword] = useState("");
  const [zoom, setZoom] = useState(1); const [focusMode,setFocusMode] = useState(false);
  const [error, setError] = useState("");
  const history = useRef(new DiagramHistory<MindNode>());
  const [selection, setSelection] = useState<string[]>([]);
  const searchTarget = useAppStore((s) => s.searchTarget);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelInspector = useRef(false);
  const cancelInlineEdit = useRef(false);
  const canvasRef = useRef<HTMLDivElement>(null);

  const open = (map: MindMap) => {
    try {
      const parsed = parseMindNode(map.root_json);
      history.current.reset(parsed); setSelection([parsed.id]); setRoot(parsed); setSelectedId(map.id); setSelectedNodeId(parsed.id); setEditingId(null); setError(""); setZoom(1);
    } catch { setError("这张导图的数据无法读取，请从备份恢复"); }
  };
  useEffect(() => {
    void fetchMindMaps().then((items) => { setMaps(items); if (items[0]) open(items[0]); }).catch(() => setError("无法加载思维导图，请重试"));
  }, []);
  useEffect(() => {
    if (searchTarget?.kind !== "mind-map") return;
    const map = maps.find((item) => item.id === searchTarget.id); if (!map) return;
    const opened = searchTarget.nodeId ? unfoldMindPath(parseMindNode(map.root_json),searchTarget.nodeId) : parseMindNode(map.root_json);
    open({ ...map,root_json:JSON.stringify(opened) }); setKeyword("");
    if (searchTarget.nodeId) { setSelectedNodeId(searchTarget.nodeId); setSelection([searchTarget.nodeId]); requestAnimationFrame(() => { canvasRef.current?.querySelector('[data-node-id="' + CSS.escape(searchTarget.nodeId!) + '"]')?.scrollIntoView({ block: "center", inline: "center" }); }); }
    useAppStore.getState().clearSearchTarget();
  }, [searchTarget, maps]);
  useEffect(() => { if (editingId) inputRef.current?.focus(); }, [editingId]);
  const visible = useMemo(() => maps.filter((item) => item.title.toLowerCase().includes(keyword.trim().toLowerCase())), [maps, keyword]);
  const layout = useMemo(() => root ? layoutMindMap(root) : null, [root]);
  const selectedNode = root && selectedNodeId ? findMindNode(root, selectedNodeId) : null;
  useEffect(() => { setInspectorDraft(selectedNode?.text ?? ""); }, [selectedNodeId, selectedNode?.text]);
  const current = maps.find((item) => item.id === selectedId);

  const apply = (next: MindNode, nextSelected = selectedNodeId, record = true) => {
    if (!selectedId) return false;
    try { next = parseMindNode(JSON.stringify(next)); } catch { setError("单张导图最多支持 2000 个主题、24 层子主题"); return false; }
    if (record) history.current.push(next);
    const id = selectedId;
    setRoot(next); setSelectedNodeId(nextSelected); if (nextSelected !== selectedNodeId) setSelection(nextSelected ? [nextSelected] : []);
    setMaps((items) => items.map((item) => item.id === id ? { ...item, title: next.text, root_json: JSON.stringify(next), updated_at: new Date().toISOString() } : item));
    queue.current = queue.current.catch(() => undefined).then(() => updateMindMap(id, next)).catch(() => { setError("导图保存失败，请重试"); });
    return true;
  };
  const beginEdit = (id: string) => { const node = root && findMindNode(root, id); if (node) { cancelInlineEdit.current = false; setSelection([id]); setSelectedNodeId(id); setDraft(node.text); setEditingId(id); } };
  const finishEdit = () => { if (cancelInlineEdit.current) { cancelInlineEdit.current = false; setEditingId(null); return; } if (root && editingId) apply(renameMindNode(root, editingId, draft), editingId); setEditingId(null); };
  const addChild = () => { if (!root || !selectedNodeId) return; const result = addMindChild(unfoldMindPath(root,selectedNodeId), selectedNodeId); if (apply(result.root, result.selectedId)) beginNew(result.selectedId); };
  const addSibling = () => { if (!root || !selectedNodeId) return; const result = addMindSibling(root, selectedNodeId); if (apply(result.root, result.selectedId)) beginNew(result.selectedId); };
  const beginNew = (id: string) => { setDraft("新主题"); setEditingId(id); };
  const undo = (redo = false) => { const next = redo ? history.current.redo() : history.current.undo(); if (next) { apply(next, next.id, false); setSelection([next.id]); } };
  const copy = () => { if (root) { copiedBranches = copyMindBranches(root, selection.length ? selection : [selectedNodeId!]); setToast("已复制主题，可跨导图粘贴"); } };
  const paste = () => { if (!root || !selectedNodeId || !copiedBranches.length) return; try { apply(pasteMindBranches(unfoldMindPath(root, selectedNodeId), selectedNodeId, copiedBranches)); } catch { setError("粘贴后超过导图大小限制"); } };
  const remove = () => {
    if (!root) return;
    const ids = (selection.length ? selection : [selectedNodeId!]).filter((id) => id !== root.id);
    if (!ids.length) return;
    if (ids.some((id) => findMindNode(root,id)?.children.length) && !window.confirm("删除所选主题及其子主题？可通过撤销恢复。")) return;
    apply(ids.reduce((tree, id) => removeMindBranch(tree, id), root), root.id); setSelection([root.id]);
  };
  const create = async () => {
    try { const item = await createMindMap(); setMaps((items) => [item, ...items]); open(item); setToast("思维导图已创建"); }
    catch { setError("新建导图失败，请重试"); }
  };
  const removeMap = async () => {
    if (!current || !window.confirm(`删除整张导图「${current.title}」？此操作无法撤销。`)) return;
    await queue.current;
    try { await deleteMindMap(current.id); const next = maps.filter((item) => item.id !== current.id); setMaps(next); if (next[0]) open(next[0]); else { setRoot(null); setSelectedId(null); } setToast("思维导图已删除"); }
    catch { setError("删除导图失败，请重试"); }
  };
  const togglePin = async () => {
    if (!current || !root) return;
    const pinned = current.pinned ? 0 : 1;
    await queue.current;
    try { await updateMindMap(current.id, root, pinned); setMaps((items) => items.map((item) => item.id === current.id ? { ...item, pinned } : item)); }
    catch { setError("置顶状态保存失败"); }
  };
  const fit = () => { if (!layout || !canvasRef.current) return; setZoom(Math.max(.1, Math.min(1.15,(canvasRef.current.clientWidth-32)/layout.width,(canvasRef.current.clientHeight-32)/layout.height))); canvasRef.current.scrollTo(0,0); };
  useEffect(() => { const frame=requestAnimationFrame(()=>fit()); return ()=>cancelAnimationFrame(frame); },[focusMode,selectedId,root?.layout,root?.density,root?.style]);
  useEffect(() => { if(!focusMode)return;const exit=(e:globalThis.KeyboardEvent)=>{if(e.key==="Escape"&&!editingId&&!document.querySelector("dialog[open]"))setFocusMode(false);};window.addEventListener("keydown",exit);return()=>window.removeEventListener("keydown",exit); },[focusMode,editingId]);
  const download = async (kind: "svg" | "md" | "png" | "pdf") => {
    if (!root) return;
    if (kind === "png" || kind === "pdf") { try { if(await saveKnowledgeExport(root.text,kind,()=>diagramBytes(mindMapSvg(root),kind)))setToast("导图已导出"); } catch(e) {setError(e instanceof Error ? e.message : "导出失败");} return; }
    const path = await save({ defaultPath: `${root.text.replace(/[\\/:*?"<>|]/g, "-") || "思维导图"}.${kind}`, filters: [{ name: kind === "svg" ? "SVG 图片" : "Markdown 大纲", extensions: [kind] }] });
    if (!path) return;
    try { await writeTextFile(path, kind === "svg" ? mindMapSvg(root) : mindOutline(root)); setToast("导图已导出"); }
    catch { setError("导出失败，请检查保存位置"); }
  };
  const saveAsNote = async () => {
    if (!root || !selectedId) return;
    try { const id = await mindMapToNote(selectedId, root); setToast("导图大纲已保存为笔记"); useAppStore.getState().openSearchTarget({ kind: "memo", id }); }
    catch { setError("保存为笔记失败，请重试"); }
  };
  const onCanvasKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (editingId || !root || event.target instanceof HTMLInputElement) return;
    if (event.ctrlKey || event.metaKey) {
      const key = event.key.toLowerCase();
      if (["z", "y", "c", "v", "a"].includes(key)) { event.preventDefault(); if (key === "z") undo(event.shiftKey); if (key === "y") undo(true); if (key === "c") copy(); if (key === "v") paste(); if (key === "a") setSelection(layout?.nodes.map((n) => n.node.id) ?? []); return; }
    }
    if (event.key === "Tab") { event.preventDefault(); addChild(); }
    else if (event.key === "Enter") { event.preventDefault(); addSibling(); }
    else if (event.key === "F2") { event.preventDefault(); if (selectedNodeId) beginEdit(selectedNodeId); }
    else if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); remove(); }
  };

  return <main className={`mind-module po-editor ${focusMode?"mind-focus-mode":""}`} style={{"--mind-paper":DIAGRAM_THEMES[root?.theme??"sky"].paper} as CSSProperties}>
    <header className="po-editor-top"><div className="po-editor-identity"><button type="button" className="po-back" onClick={() => setNav("notes")} aria-label="返回思序笔记">←</button><span className="po-kind">思维导图</span><span className="po-file-name">{privacyMode ? "内容已隐藏" : current?.title ?? "未打开导图"}</span><small>本地自动保存</small></div><div className="po-top-actions">{root&&<MindAppearancePicker root={root} onApply={apply} disabled={privacyMode}/>}<button type="button" disabled={privacyMode} aria-pressed={focusMode} onClick={()=>setFocusMode(!focusMode)}>{focusMode?"退出专注":"专注"}</button><KnowledgeLibraryButton /><button type="button" onClick={() => setNav("flowcharts")}>流程图</button><details className="diagram-export"><summary>导出</summary><div>{(["png","pdf","svg","md"] as const).map((kind)=><button type="button" key={kind} disabled={!root||privacyMode} onClick={()=>void download(kind)}>导出 {kind.toUpperCase()}</button>)}</div></details></div></header>
    <aside className="mind-library">
      <div className="mind-library-head"><div><small>想法的结构</small><h2>思维导图</h2></div><button type="button" onClick={() => void create()}>＋ 新建</button></div>
      <KnowledgeTemplatePicker kind="mind-map" onChoose={async(id)=>{try{const tree=templateMindMap(id);const item=await createMindMap(tree.text,tree);setMaps((all)=>[item,...all]);open(item);return true;}catch{setError("创建模板失败");return false;}}}/>
      <input className="mind-search" value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder="搜索导图标题" aria-label="搜索导图标题" />
      <div className="mind-map-list">{visible.map((item) => <button type="button" key={item.id} className={item.id === selectedId ? "active" : ""} onClick={() => open(item)}><strong>{item.pinned ? "● " : ""}{privacyMode ? "思维导图" : item.title}</strong><span>{new Date(item.updated_at).toLocaleDateString("zh-CN")}</span></button>)}{!visible.length && <p>{keyword ? "没有找到导图" : "新建一张导图，梳理想法与计划"}</p>}</div>
    </aside>
    <section className="mind-workspace">
      {error && <div className="mind-error" role="alert">{error}<button type="button" onClick={() => setError("")}>关闭</button></div>}
      {privacyMode ? <div className="mind-empty"><strong>无痕模式已开启</strong><span>思维导图内容暂时隐藏</span><button type="button" onClick={() => setNav("settings")}>前往设置</button></div> : root && layout ? <>
        <header className="mind-toolbar"><div><small>选中主题</small><strong>{selectedNode?.text ?? root.text}</strong><span>{layout.nodes.length} 个主题 · 自动保存</span></div><div className="mind-tools"><button type="button" disabled={!history.current.canUndo} onClick={() => undo()} title="Ctrl+Z">撤销</button><button type="button" disabled={!history.current.canRedo} onClick={() => undo(true)} title="Ctrl+Shift+Z">重做</button><button type="button" className="is-primary" onClick={addChild} title="Tab">＋ 子主题</button><button type="button" onClick={addSibling} title="Enter">＋ 同级</button><button type="button" onClick={() => selectedNodeId && beginEdit(selectedNodeId)} title="F2">重命名</button><button type="button" disabled={selectedNodeId === root.id} onClick={remove} title="Delete">删除主题</button><details className="mind-more"><summary>更多操作</summary><div><button type="button" onClick={copy}>复制主题 Ctrl+C</button><button type="button" onClick={paste}>粘贴为子主题 Ctrl+V</button><button type="button" onClick={() => void togglePin()}>{current?.pinned ? "取消置顶" : "置顶"}</button><button type="button" onClick={() => void saveAsNote()}>保存为笔记</button><button type="button" onClick={() => void download("svg")}>导出 SVG</button><button type="button" onClick={() => void download("md")}>导出大纲</button><button type="button" className="danger" onClick={() => void removeMap()}>删除导图</button></div></details></div></header>
        <div ref={canvasRef} className="mind-canvas-scroll" tabIndex={0} onKeyDown={onCanvasKeyDown} aria-label="思维导图画布">
          <div className="mind-canvas" style={{ width: layout.width * zoom, height: layout.height * zoom }}>
            <div className="mind-canvas-inner" style={{ width: layout.width, height: layout.height, transform: `translate(-50%, -50%) scale(${zoom})` }}>
              <svg className="mind-links" width={layout.width} height={layout.height} aria-hidden="true">{layout.nodes.filter((item) => item.parentId).map((item) => { const parent = layout.nodes.find((entry) => entry.node.id === item.parentId)!; return <path key={item.node.id} d={mindConnector(parent,item,root)} stroke={mindBranchVisual(root,item.node,item.depth,item.branch).color} fill="none" strokeWidth={mindBranchVisual(root,item.node,item.depth,item.branch).width} strokeLinecap="round" strokeLinejoin="round" />; })}</svg>
              {layout.nodes.map((item) => <div key={item.node.id} data-node-id={item.node.id} className={`mind-node ${item.depth === 0 ? "root" : ""} ${selection.includes(item.node.id) || selectedNodeId === item.node.id ? "selected" : ""}`} style={{ left: item.x, top: item.y, ...mindNodeCss(root,item.node,item.depth,item.branch) } as CSSProperties} onClick={(event) => { const multi = event.shiftKey || event.ctrlKey || event.metaKey; const ids = multi ? selection.includes(item.node.id) ? selection.filter((id) => id !== item.node.id) : [...selection, item.node.id] : [item.node.id]; setSelection(ids); setSelectedNodeId(ids.includes(item.node.id) ? item.node.id : ids.at(-1) ?? null); if (editingId !== item.node.id) canvasRef.current?.focus(); }} onDoubleClick={() => beginEdit(item.node.id)}>{item.node.children.length>0 && <button type="button" className="mind-fold" aria-label={(item.node.collapsed?"展开":"折叠")+"分支："+item.node.text} onClick={(e)=>{e.stopPropagation();apply(updateMindStyle(root,item.node.id,{collapsed:!item.node.collapsed}),item.node.id);setSelection([item.node.id]);}}>{item.node.collapsed?"+":"−"}</button>}{editingId === item.node.id ? <input ref={inputRef} maxLength={160} value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={finishEdit} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } if (event.key === "Escape") { event.preventDefault(); cancelInlineEdit.current = true; setEditingId(null); } }} /> : <span className="mind-node-label" title={item.node.text}>{mindMetrics(item.node,item.depth,root).lines.join("\n")}</span>}</div>)}
            </div>
          </div>
        </div>
        <aside className="mind-inspector po-inspector"><div className="po-inspector-heading"><strong>主题</strong><span>当前选中</span></div>{selectedNode && root ? <><label className="po-field">主题文字<input maxLength={160} value={inspectorDraft} onChange={(event) => setInspectorDraft(event.target.value)} onBlur={() => { if (cancelInspector.current) { cancelInspector.current = false; return; } if (inspectorDraft !== selectedNode.text) apply(renameMindNode(root, selectedNode.id, inspectorDraft), selectedNode.id); }} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); if (event.key === "Escape") { cancelInspector.current = true; setInspectorDraft(selectedNode.text); event.currentTarget.blur(); } }} /></label><label className="po-field">节点配色<input type="color" aria-label="主题节点配色" value={selectedNode.color ?? DIAGRAM_THEMES[root.theme ?? "sky"].accent} onChange={(e)=>apply(updateMindStyle(root,selectedNode.id,{color:e.target.value}))}/></label><button type="button" onClick={()=>apply(updateMindStyle(root,selectedNode.id,{color:undefined}))}>恢复自动配色</button><div className="po-inspector-meta"><span>子主题</span><strong>{selectedNode.children.length}</strong></div><div className="po-inspector-actions"><button type="button" onClick={addChild}>添加子主题 <kbd>Tab</kbd></button><button type="button" onClick={addSibling}>添加同级 <kbd>Enter</kbd></button><button type="button" disabled={selectedNodeId === root.id} onClick={remove}>删除主题</button></div></> : <p>选择画布中的主题后，可在这里编辑。</p>}<details className="diagram-settings"><summary>布局与主题</summary><label className="po-field">布局<select aria-label="导图布局" value={root.layout ?? "right"} onChange={(e)=>apply({...root,layout:e.target.value as MindNode["layout"]})}>{MIND_LAYOUTS.map((l)=><option key={l.id} value={l.id}>{l.name}</option>)}</select></label><label className="po-field">主题<select aria-label="导图主题" value={root.theme ?? "sky"} onChange={(e)=>apply({...root,theme:e.target.value as MindNode["theme"]})}>{Object.entries(DIAGRAM_THEMES).map(([id,t])=><option key={id} value={id}>{t.name}</option>)}</select></label><button type="button" onClick={fit}>适应窗口</button></details>{selectedId && <KnowledgeTools key={selectedId} kind="mind-map" id={selectedId} taskText={selectedNode?.text} />}<div className="po-inspector-section"><strong>文件</strong><button type="button" onClick={() => void saveAsNote()} disabled={!root}>保存大纲为笔记</button><button type="button" onClick={() => void download("md")} disabled={!root}>导出 Markdown 大纲</button></div></aside>
        <footer className="mind-footer"><span>Shift 点选多选 · Ctrl+C/V 复制粘贴 · Ctrl+Z 撤销</span><div><button type="button" onClick={() => setZoom((value) => Math.max(.1, +(value - .1).toFixed(1)))}>－</button><span>{Math.round(zoom * 100)}%</span><button type="button" onClick={() => setZoom((value) => Math.min(1.8, +(value + .1).toFixed(1)))}>＋</button><button type="button" onClick={fit}>适应窗口</button><button type="button" onClick={() => setZoom(1)}>100%</button></div></footer>
      </> : <div className="mind-empty"><strong>把想法画出来</strong><span>从一个中心主题开始，逐层展开计划、知识或灵感</span><button type="button" onClick={() => void create()}>新建思维导图</button></div>}
    </section>
  </main>;
}
