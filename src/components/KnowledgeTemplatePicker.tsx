import { useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { FLOW_TEMPLATES, MAP_TEMPLATES, NOTE_TEMPLATES, templateFlowchart, templateMindMap } from "@/lib/knowledgeTemplates";
import { mindMapSvg } from "@/lib/mindMap";
import { flowchartSvg } from "@/lib/flowchart";
import { DiagramPreview } from "./MindAppearancePicker";

export function KnowledgeTemplatePicker({kind,onChoose,disabled=false}:{kind:"note"|"mind-map"|"flowchart";onChoose:(id:string)=>Promise<boolean>;disabled?:boolean}) {
  const dialog=useRef<HTMLDialogElement>(null);const [selected,setSelected]=useState("");const [busy,setBusy]=useState(false);const [error,setError]=useState("");
  const templates=kind==="note"?NOTE_TEMPLATES:kind==="mind-map"?MAP_TEMPLATES:FLOW_TEMPLATES;const current=templates.find((t)=>t.id===selected)??templates[0];
  const diagram = useMemo(()=>kind==="mind-map"?mindMapSvg(templateMindMap(current.id)):kind==="flowchart"?flowchartSvg(templateFlowchart(current.id).graph):null,[kind,current.id]);
  return <><button type="button" className="knowledge-template-trigger" disabled={disabled} onClick={()=>{setError("");dialog.current?.showModal();}}>从模板新建</button><dialog ref={dialog} className="sixu-template-dialog" onCancel={(e)=>{if(busy)e.preventDefault();}}><header><div><small>思序笔记 · 从这里开始</small><h2>选择一个起点</h2></div><button type="button" aria-label="关闭模板" disabled={busy} onClick={()=>dialog.current?.close()}>×</button></header><div className="sixu-template-body"><nav>{templates.map((t)=><button type="button" key={t.id} aria-pressed={current.id===t.id} onClick={()=>setSelected(t.id)}><strong>{t.name}</strong><span>{t.description}</span></button>)}</nav><article><h3>{current.name}</h3><p>{current.description}</p>{diagram?<DiagramPreview svg={diagram} label={current.name+"模板预览"}/>:<div className="notes-prose"><ReactMarkdown remarkPlugins={[remarkGfm]}>{current.content}</ReactMarkdown></div>}</article></div>{error&&<p role="alert">{error}</p>}<footer><span>新建独立文件，之后可自由修改</span><button type="button" className="knowledge-primary" disabled={busy} onClick={()=>{setBusy(true);void onChoose(current.id).then((ok)=>{if(ok)dialog.current?.close();else setError("创建未完成，请关闭模板查看原因");}).catch(()=>setError("模板创建失败，请重试")).finally(()=>setBusy(false));}}>{busy?"正在创建…":"使用此模板"}</button></footer></dialog></>;
}
