import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import { createId } from "@/lib/dates";
import { createFlowchart, deleteFlowchart, fetchFlowcharts, updateFlowchart } from "@/lib/db/flowcharts";
import { flowchartSvg, flowNodeVisual, parseFlowGraph } from "@/lib/flowchart";
import type { Flowchart, FlowGraph, FlowNodeKind } from "@/types";
import { useAppStore } from "@/store/app";

import { KnowledgeTools } from "./KnowledgeTools";
import { KnowledgeLibraryButton } from "./KnowledgeLibrary";
import { DiagramHistory, copyFlowSelection, pasteFlowSelection } from "@/lib/diagramEditing";
import { DIAGRAM_THEMES, alignFlowNodes, autoLayoutFlow, flowConnector } from "@/lib/diagramLayout";
import { diagramBytes, saveKnowledgeExport } from "@/lib/knowledgeExport";
import { KnowledgeTemplatePicker } from "./KnowledgeTemplatePicker";
import { templateFlowchart } from "@/lib/knowledgeTemplates";
let copiedFlow: FlowGraph = { nodes: [], edges: [] };

const labels: Record<FlowNodeKind, string> = { start: "开始", process: "处理步骤", decision: "判断条件", end: "结束" };

export function FlowchartsView() {
  const setToast = useAppStore((state) => state.setToast);
  const privacyMode = useAppStore((state) => state.settings.privacyMode);
  const setNav = useAppStore((state) => state.setNav);
  const [items, setItems] = useState<Flowchart[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [graph, setGraph] = useState<FlowGraph | null>(null);
  const graphRef = useRef<FlowGraph | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [newKind, setNewKind] = useState<FlowNodeKind>("process");
  const [libraryTab, setLibraryTab] = useState<"shapes" | "files">("shapes");
  const [zoom,setZoom]=useState(1);
  const [error, setError] = useState("");
  const history = useRef(new DiagramHistory<{ graph: FlowGraph; title: string }>());
  const [selection, setSelection] = useState<string[]>([]);
  const [edgeId, setEdgeId] = useState<string | null>(null);
  const searchTarget = useAppStore((s) => s.searchTarget);
  const canvasRef = useRef<HTMLDivElement>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const drag = useRef<{ ids: string[]; before: FlowGraph; pointerX: number; pointerY: number } | null>(null);

  const open = (item: Flowchart) => {
    try { const parsed = parseFlowGraph(item.graph_json); history.current.reset({ graph: parsed, title: item.title }); setZoom(1); setSelection(parsed.nodes[0] ? [parsed.nodes[0].id] : []); setEdgeId(null); setGraph(parsed); graphRef.current = parsed; setTitle(item.title); setActiveId(item.id); setSelectedId(parsed.nodes[0]?.id ?? null); setConnectFrom(null); setError(""); }
    catch { setError("这张流程图的数据无法读取，请从备份恢复"); }
  };
  useEffect(() => { void fetchFlowcharts().then((list) => { setItems(list); if (list[0]) open(list[0]); }).catch(() => setError("无法加载流程图")); }, []);
  useEffect(() => {
    if (searchTarget?.kind !== "flowchart") return;
    const item = items.find((i) => i.id === searchTarget.id); if (!item) return;
    open(item);
    if (searchTarget.nodeId) { setSelectedId(searchTarget.nodeId); setSelection([searchTarget.nodeId]); requestAnimationFrame(() => { canvasRef.current?.querySelector('[data-node-id="' + CSS.escape(searchTarget.nodeId!) + '"]')?.scrollIntoView({ block: "center", inline: "center" }); }); }
    useAppStore.getState().clearSearchTarget();
  }, [searchTarget, items]);
  const active = items.find((item) => item.id === activeId);
  const selectedEdge = graph?.edges.find((e) => e.id === edgeId);
  const selected = graph?.nodes.find((node) => node.id === selectedId);
  const dimensions = useMemo(() => graph ? { width: Math.max(560, ...graph.nodes.map((node) => node.x + 280)), height: Math.max(500, ...graph.nodes.map((node) => node.y + 180)) } : null, [graph]);

  const apply = (next: FlowGraph, nextTitle = title, record = true) => {
    if (record) history.current.push({ graph: next, title: nextTitle });
    graphRef.current = next; setGraph(next); setTitle(nextTitle);
    if (!activeId) return;
    const id = activeId;
    setItems((list) => list.map((item) => item.id === id ? { ...item, title: nextTitle, graph_json: JSON.stringify(next), updated_at: new Date().toISOString() } : item));
    queue.current = queue.current.catch(() => undefined).then(() => updateFlowchart(id, nextTitle, next)).catch(() => setError("流程图保存失败，请重试"));
  };
  const undo = (redo = false) => { const next = redo ? history.current.redo() : history.current.undo(); if (next) { apply(next.graph, next.title, false); setSelectedId(null); setSelection([]); setEdgeId(null); setConnectFrom(null); } };
  const copy = () => { if (graph) { copiedFlow = copyFlowSelection(graph, selection.length ? selection : [selectedId!]); setToast("已复制节点及内部连线，可跨流程图粘贴"); } };
  const paste = () => { if (!graph || !copiedFlow.nodes.length) return; try { const result = pasteFlowSelection(graph, copiedFlow); apply(result.graph); copiedFlow = copyFlowSelection(result.graph, result.ids); setSelection(result.ids); setSelectedId(result.ids[0] ?? null); } catch { setError("粘贴后超过流程图大小限制"); } };
  const onCanvasKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    const key = event.key.toLowerCase();
    if (event.ctrlKey || event.metaKey) { if (["z","y","c","v","a"].includes(key)) { event.preventDefault(); if (key === "z") undo(event.shiftKey); if (key === "y") undo(true); if (key === "c") copy(); if (key === "v") paste(); if (key === "a") setSelection(graph?.nodes.map((n) => n.id) ?? []); } }
    else if (key === "delete" || key === "backspace") { event.preventDefault(); if (edgeId && graph) { apply({ ...graph, edges: graph.edges.filter((e) => e.id !== edgeId) }); setEdgeId(null); } else removeNode(); }
    else if (key === "escape") { setConnectFrom(null); setSelection([]); setSelectedId(null); setEdgeId(null); }
  };
  const create = async () => {
    try { const item = await createFlowchart(); setItems((list) => [item, ...list]); open(item); setToast("流程图已创建"); }
    catch { setError("新建流程图失败"); }
  };
  const addNode = (kind: FlowNodeKind = newKind) => {
    if (!graph) return;
    if (graph.nodes.length >= 200) { setError("单张流程图最多支持 200 个节点"); return; }
    const id = createId();
    const x = selected ? selected.x : 100;
    const y = selected ? Math.min(10000, selected.y + 140) : 90;
    apply({ ...graph, nodes: [...graph.nodes, { id, kind, label: kind === "process" ? "新步骤" : kind === "decision" ? "待判断" : labels[kind], x, y }] });
    setNewKind(kind);
    setSelectedId(id); setSelection([id]); setEdgeId(null);
  };
  const onNodeClick = (id: string, multi: boolean) => {
    setEdgeId(null); const ids = multi ? selection.includes(id) ? selection.filter((i) => i !== id) : [...selection,id] : selection.includes(id) ? selection : [id]; setSelection(ids);
    if (connectFrom && graph && connectFrom !== id) {
      if (graph.edges.length >= 500) setError("单张流程图最多支持 500 条连线");
      else if (!graph.edges.some((edge) => edge.from === connectFrom && edge.to === id)) apply({ ...graph, edges: [...graph.edges, { id: createId(), from: connectFrom, to: id }] });
      setConnectFrom(null);
    }
    setSelectedId(ids.includes(id) ? id : ids.at(-1) ?? null);
  };
  const removeNode = () => {
    if (!graph) return;
    const ids = new Set(selection.length ? selection : [selectedId!]);
    apply({ ...graph, nodes: graph.nodes.filter((node) => !ids.has(node.id)), edges: graph.edges.filter((edge) => !ids.has(edge.from) && !ids.has(edge.to)) });
    setSelectedId(null); setSelection([]); setConnectFrom(null);
  };
  const onPointerDown = (event: PointerEvent<HTMLButtonElement>, id: string) => {
    if (connectFrom || event.shiftKey || event.ctrlKey || event.metaKey || event.button !== 0 || !graphRef.current) return;
    const ids = selection.includes(id) ? selection : [id];
    drag.current = { ids, before: graphRef.current, pointerX: event.clientX, pointerY: event.clientY };
    setSelection(ids); setSelectedId(id); setEdgeId(null); event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const current = drag.current; if (!current || !graphRef.current) return;
    const chosen = current.before.nodes.filter((n) => current.ids.includes(n.id));
    const dx = Math.min(10000 - Math.max(...chosen.map((n) => n.x)), Math.max(20 - Math.min(...chosen.map((n) => n.x)), Math.round((event.clientX - current.pointerX)/zoom)));
    const dy = Math.min(10000 - Math.max(...chosen.map((n) => n.y)), Math.max(20 - Math.min(...chosen.map((n) => n.y)), Math.round((event.clientY - current.pointerY)/zoom)));
    const next = { ...current.before, nodes: current.before.nodes.map((node) => current.ids.includes(node.id) ? { ...node, x: node.x + dx, y: node.y + dy } : node) };
    graphRef.current = next; setGraph(next);
  };
  const onPointerUp = () => {
    if (drag.current && graphRef.current) apply(graphRef.current);
    drag.current = null;
  };
  const removeChart = async () => {
    if (!active || !window.confirm(`删除「${active.title}」？此操作无法撤销。`)) return;
    await queue.current;
    try { await deleteFlowchart(active.id); const next = items.filter((item) => item.id !== active.id); setItems(next); if (next[0]) open(next[0]); else { setActiveId(null); setGraph(null); graphRef.current = null; } setToast("流程图已删除"); }
    catch { setError("删除流程图失败"); }
  };
  const fit = () => { if (!dimensions||!canvasRef.current)return; setZoom(Math.max(.1,Math.min(1.8,(canvasRef.current.clientWidth-32)/dimensions.width,(canvasRef.current.clientHeight-32)/dimensions.height)));canvasRef.current.scrollTo(0,0); };
  const exportSvg = async (format: "svg"|"png"|"pdf" = "svg") => {
    if (!graph) return;
    if(format!=="svg"){try{if(await saveKnowledgeExport(title,format,()=>diagramBytes(flowchartSvg(graph),format)))setToast("流程图已导出");}catch(e){setError(e instanceof Error?e.message:"导出失败");}return;}
    const path = await save({ defaultPath: `${title.replace(/[\\/:*?"<>|]/g, "-") || "流程图"}.svg`, filters: [{ name: "SVG 图片", extensions: ["svg"] }] });
    if (!path) return;
    try { await writeTextFile(path, flowchartSvg(graph)); setToast("流程图已导出"); }
    catch { setError("导出流程图失败"); }
  };

  return <main className="flow-module po-editor">
    <header className="po-editor-top"><div className="po-editor-identity"><button type="button" className="po-back" onClick={() => setNav("notes")} aria-label="返回思序笔记">←</button><span className="po-kind">流程图</span><span className="po-file-name">{privacyMode ? "内容已隐藏" : graph ? <input aria-label="流程图标题" value={title} onChange={(event) => apply(graph, event.target.value)} /> : "未打开流程图"}</span><small>本地自动保存</small></div><div className="po-top-actions"><KnowledgeLibraryButton /><button type="button" onClick={() => setNav("mind-maps")}>思维导图</button><button type="button" onClick={() => { setLibraryTab("files"); void create(); }}>＋ 新建</button><details className="diagram-export"><summary>导出</summary><div>{(["png","pdf","svg"] as const).map((format)=><button type="button" key={format} disabled={!graph||privacyMode} onClick={()=>void exportSvg(format)}>导出 {format.toUpperCase()}</button>)}</div></details></div></header>
    <aside className="flow-library"><div className="po-library-tabs"><button type="button" className={libraryTab === "shapes" ? "active" : ""} onClick={() => setLibraryTab("shapes")}>图形</button><button type="button" className={libraryTab === "files" ? "active" : ""} onClick={() => setLibraryTab("files")}>文件</button></div>{libraryTab === "shapes" ? <div className="flow-shapes"><KnowledgeTemplatePicker kind="flowchart" onChoose={async(id)=>{try{const t=templateFlowchart(id);const item=await createFlowchart(t.graph,t.title);setItems((all)=>[item,...all]);open(item);return true;}catch{setError("创建模板失败");return false;}}}/><small>基础图形</small>{(["start", "process", "decision", "end"] as const).map((kind) => <button type="button" className="flow-shape-item" key={kind} onClick={() => addNode(kind)} disabled={!graph || privacyMode}><span className={`flow-shape-preview ${kind}`} aria-hidden="true" /><span>{labels[kind]}</span><span aria-hidden="true">＋</span></button>)}<p>点击图形添加到画布，拖动节点调整位置。</p></div> : <><div className="flow-library-head"><div><small>本地文件</small><h2>我的流程图</h2></div></div><div className="flow-list">{items.map((item) => <button type="button" key={item.id} className={activeId === item.id ? "active" : ""} onClick={() => open(item)}><strong>{privacyMode ? "流程图" : item.title}</strong><small>{new Date(item.updated_at).toLocaleDateString("zh-CN")}</small></button>)}{!items.length && <p>新建流程图，梳理步骤与判断</p>}</div></>}</aside>
    <section className="flow-workspace">
      {error && <div className="mind-error" role="alert">{error}<button type="button" onClick={() => setError("")}>关闭</button></div>}
      {privacyMode ? <div className="mind-empty"><strong>无痕模式已开启</strong><span>流程图内容暂时隐藏</span><button type="button" onClick={() => setNav("settings")}>前往设置</button></div> : graph && dimensions ? <>
        <header className="flow-toolbar"><div className="flow-title"><small>编辑画布</small><strong>{graph.nodes.length} 个节点 · {graph.edges.length} 条连线</strong></div><div className="flow-actions"><button type="button" disabled={!history.current.canUndo} onClick={() => undo()}>撤销</button><button type="button" disabled={!history.current.canRedo} onClick={() => undo(true)}>重做</button><select aria-label="新节点类型" value={newKind} onChange={(event) => setNewKind(event.target.value as FlowNodeKind)}>{Object.entries(labels).map(([kind,label]) => <option key={kind} value={kind}>{label}</option>)}</select><button type="button" className="is-primary" onClick={() => addNode()}>＋ 节点</button><button type="button" disabled={!selectedId} onClick={() => setConnectFrom(selectedId)}>{connectFrom ? "点选目标节点" : "连接节点"}</button><details className="mind-more"><summary>更多操作</summary><div><button type="button" onClick={copy}>复制节点 Ctrl+C</button><button type="button" onClick={paste}>粘贴节点 Ctrl+V</button><button type="button" onClick={() => void exportSvg()}>导出 SVG</button><button type="button" className="danger" onClick={() => void removeChart()}>删除流程图</button></div></details></div></header>
        <div className="flow-canvas-scroll" style={{"--flow-paper":DIAGRAM_THEMES[graph.theme??"sky"].paper,"--flow-grid":DIAGRAM_THEMES[graph.theme??"sky"].accent+"16"} as CSSProperties} ref={canvasRef} tabIndex={0} aria-label="流程图画布" onKeyDown={onCanvasKey}><div style={{width:dimensions.width*zoom,height:dimensions.height*zoom}}><div className="flow-canvas" style={{ width: dimensions.width, height: dimensions.height,transform:`scale(${zoom})`,transformOrigin:"0 0" }}><svg width={dimensions.width} height={dimensions.height}><defs><marker id="flow-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8" fill={DIAGRAM_THEMES[graph.theme??"sky"].accent} /></marker></defs>{graph.edges.map((edge) => { const from = graph.nodes.find((node) => node.id === edge.from); const to = graph.nodes.find((node) => node.id === edge.to); if (!from || !to) return null; const connector=flowConnector(from,to,edge),d=connector.d;
          const select = () => { setEdgeId(edge.id); setSelectedId(null); setSelection([]); setConnectFrom(null); };
          return <g key={edge.id}><path d={d} fill="none" stroke={DIAGRAM_THEMES[graph.theme??"sky"].accent} strokeWidth={edgeId === edge.id ? 3 : 2} markerEnd="url(#flow-arrow)" /><path d={d} className="flow-edge-hit" tabIndex={0} role="button" aria-label={"选择连线：" + from.label + " → " + to.label + (edge.label ? "，" + edge.label : "")} onClick={select} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(); } }} />{edge.label && <text className="flow-edge-label" style={{fill:DIAGRAM_THEMES[graph.theme??"sky"].text,stroke:DIAGRAM_THEMES[graph.theme??"sky"].paper}} x={connector.labelX} y={connector.labelY} textAnchor="middle" onClick={select}>{edge.label}</text>}</g>; })}</svg>{graph.nodes.map((node) => <button type="button" key={node.id} data-node-id={node.id} className={`flow-node ${node.kind} ${selection.includes(node.id) || selectedId === node.id ? "selected" : ""} ${connectFrom === node.id ? "connecting" : ""}`} style={{ left: node.x, top: node.y,borderColor:flowNodeVisual(graph,node).stroke,background:flowNodeVisual(graph,node).fill,color:flowNodeVisual(graph,node).text }} onClick={(event) => onNodeClick(node.id, event.shiftKey || event.ctrlKey || event.metaKey)} onPointerDown={(event) => onPointerDown(event, node.id)} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}><span className="flow-node-type">{labels[node.kind]}</span><strong>{node.label}</strong></button>)}</div></div></div>
        <aside className="flow-inspector po-inspector"><div className="po-inspector-heading"><strong>节点</strong><span>属性</span></div>{selectedEdge ? <><label className="po-field">连线文字<input aria-label="连线文字" maxLength={80} value={selectedEdge.label ?? ""} placeholder="例如：是 / 否" onChange={(e) => apply({ ...graph, edges: graph.edges.map((edge) => edge.id === edgeId ? { ...edge, label: e.target.value } : edge) })} /></label><label className="po-field">线型<select aria-label="连线线型" value={selectedEdge.route??"curve"} onChange={(e)=>apply({...graph,edges:graph.edges.map((edge)=>edge.id===edgeId?{...edge,route:e.target.value as "curve"|"orthogonal"|"straight"}:edge)})}><option value="curve">曲线</option><option value="orthogonal">折线</option><option value="straight">直线</option></select></label><label className="po-field">连接方向<select aria-label="连线方向" value={selectedEdge.direction??"auto"} onChange={(e)=>apply({...graph,edges:graph.edges.map((edge)=>edge.id===edgeId?{...edge,direction:e.target.value as "auto"|"vertical"|"horizontal"}:edge)})}><option value="auto">自动判断</option><option value="vertical">上下连接</option><option value="horizontal">左右连接</option></select></label><button type="button" onClick={() => { apply({ ...graph, edges: graph.edges.filter((edge) => edge.id !== edgeId) }); setEdgeId(null); }}>删除这条连线</button></> : selected ? <><label className="po-field">文字<input value={selected.label} onChange={(event) => apply({ ...graph, nodes: graph.nodes.map((node) => node.id === selected.id ? { ...node, label: event.target.value } : node) })} /></label><label className="po-field">形状<select value={selected.kind} onChange={(event) => apply({ ...graph, nodes: graph.nodes.map((node) => node.id === selected.id ? { ...node, kind: event.target.value as FlowNodeKind } : node) })}>{Object.entries(labels).map(([kind,label]) => <option key={kind} value={kind}>{label}</option>)}</select></label><label className="po-field">节点配色<input type="color" aria-label="流程节点配色" value={selected.color??DIAGRAM_THEMES[graph.theme??"sky"].accent} onChange={(e)=>apply({...graph,nodes:graph.nodes.map((n)=>n.id===selected.id?{...n,color:e.target.value}:n)})}/></label><button type="button" onClick={()=>apply({...graph,nodes:graph.nodes.map((n)=>n.id===selected.id?{...n,color:undefined}:n)})}>恢复默认配色</button><div className="po-inspector-meta"><span>关联连线</span><strong>{graph.edges.filter((edge) => edge.from === selected.id || edge.to === selected.id).length}</strong></div><div className="po-inspector-actions"><button type="button" onClick={() => setConnectFrom(selected.id)}>从此节点连线</button><button type="button" onClick={() => apply({ ...graph, edges: graph.edges.filter((edge) => edge.from !== selected.id && edge.to !== selected.id) })}>清除连线</button><button type="button" className="danger" onClick={removeNode}>删除节点</button></div></> : <p>选择画布中的节点后，可在这里编辑。</p>}<details className="diagram-settings"><summary>排版与主题</summary><label className="po-field">主题<select aria-label="流程图主题" value={graph.theme??"sky"} onChange={(e)=>apply({...graph,theme:e.target.value as FlowGraph["theme"]})}>{Object.entries(DIAGRAM_THEMES).map(([id,t])=><option key={id} value={id}>{t.name}</option>)}</select></label><button type="button" onClick={()=>apply(autoLayoutFlow(graph))}>自动排版 · 从上到下</button><button type="button" onClick={()=>apply(autoLayoutFlow(graph,"horizontal"))}>自动排版 · 从左到右</button>{([["left","左对齐"],["top","顶对齐"],["center-x","水平居中"],["center-y","垂直居中"],["distribute-x","横向均分"],["distribute-y","纵向均分"]] as const).map(([id,label])=><button type="button" key={id} disabled={selection.length<2} onClick={()=>apply(alignFlowNodes(graph,selection,id))}>{label}</button>)}</details>{activeId && <KnowledgeTools key={activeId} kind="flowchart" id={activeId} taskText={selected?.label} />}<div className="po-inspector-section"><strong>文件</strong><button type="button" onClick={() => void exportSvg()}>导出 SVG</button><button type="button" className="danger" onClick={() => void removeChart()}>删除流程图</button></div></aside>
        <footer className="flow-status"><span>Shift 点选多选 · Ctrl+C/V 复制粘贴 · 点击连线添加文字</span><div className="diagram-zoom"><button type="button" aria-label="缩小流程图" onClick={()=>setZoom((v)=>Math.max(.1,v-.1))}>−</button><span>{Math.round(zoom*100)}%</span><button type="button" aria-label="放大流程图" onClick={()=>setZoom((v)=>Math.min(1.8,v+.1))}>＋</button><button type="button" onClick={fit}>适应窗口</button><button type="button" onClick={()=>setZoom(1)}>100%</button></div></footer>
      </> : <div className="mind-empty"><strong>把流程理清楚</strong><span>用开始、处理、判断和结束节点画出流程</span><button type="button" onClick={() => void create()}>新建流程图</button></div>}
    </section>
  </main>;
}
