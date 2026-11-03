import { useEffect, useMemo, useRef, useState } from "react";
import type { DiagramTheme, MindNode } from "@/types";
import { DIAGRAM_THEMES } from "@/lib/diagramLayout";
import { clearMindColors, MIND_LAYOUTS, MIND_STYLES } from "@/lib/mindAppearance";
import { mindMapSvg } from "@/lib/mindMap";

export function DiagramPreview({ svg, label, className = "" }: { svg:string; label:string; className?:string }) {
  return <div className={"sixu-diagram-preview " + className} role="img" aria-label={label} dangerouslySetInnerHTML={{__html:svg}} />;
}
const sample: MindNode = {id:"r",text:"思序",children:[{id:"a",text:"记录",children:[{id:"a1",text:"灵感",children:[]}]},{id:"b",text:"梳理",children:[]},{id:"c",text:"行动",children:[]}]};
const appearanceKeys = ["theme","style","layout","density","branchLine","colorMode"] as const;
/** Keep the preview responsive even when the document contains thousands of topics. */
function previewTree(root: MindNode) {
  let count=0;
  const visit=(n:MindNode,depth:number):MindNode=>{count++;const children:MindNode[]=[];if(depth<3)for(const child of n.children.slice(0,8)){if(count>=45)break;children.push(visit(child,depth+1));}return {...n,children,collapsed:false};};
  return visit(root,0);
}
export function MindAppearancePicker({root,onApply,disabled=false}:{root:MindNode;onApply:(root:MindNode)=>boolean;disabled?:boolean}) {
  const dialog=useRef<HTMLDialogElement>(null), [draft,setDraft]=useState(root), [uniform,setUniform]=useState(false);
  useEffect(()=>{if(disabled)dialog.current?.close();},[disabled]);
  const patch=(value:Partial<MindNode>)=>setDraft((n)=>({...n,...value}));
  const preview=useMemo(()=>mindMapSvg(uniform?clearMindColors(previewTree(draft)):previewTree(draft)),[draft,uniform]);
  const theme=DIAGRAM_THEMES[draft.theme??"sky"];
  const apply=()=>{const next={...(uniform?clearMindColors(root):root)};for(const key of appearanceKeys)Object.assign(next,{[key]:draft[key]});if(onApply(next))dialog.current?.close();};
  return <>
    <button type="button" className="mind-appearance-trigger" disabled={disabled} onClick={()=>{setDraft(root);setUniform(false);dialog.current?.showModal();dialog.current?.querySelector(".sixu-appearance-options")?.scrollTo(0,0);}}>样式</button>
    <dialog ref={dialog} className="sixu-appearance-dialog" aria-labelledby="mind-appearance-title">
      <header><div><small>思序笔记 · 思维导图</small><h2 id="mind-appearance-title">导图样式</h2></div><button type="button" aria-label="关闭样式面板" onClick={()=>dialog.current?.close()}>×</button></header>
      <div className="sixu-appearance-body">
        <section className="sixu-appearance-options" aria-label="导图外观设置">
          <h3>配色<span>每条主分支，自成一组</span></h3>
          <div className="sixu-theme-grid">{Object.entries(DIAGRAM_THEMES).map(([id,t])=><button type="button" key={id} aria-label={"配色："+t.name} aria-pressed={(draft.theme??"sky")===id} onClick={()=>patch({theme:id as DiagramTheme})}>
            <DiagramPreview svg={mindMapSvg({...sample,theme:id as DiagramTheme,style:draft.style??"card",layout:"balanced",density:"compact"})} label={t.name+"配色示意"}/><span><strong>{t.name}</strong><i aria-hidden="true">{t.palette.slice(0,3).map((color)=><b key={color} style={{background:color}}/>)}</i></span>
          </button>)}</div>
          <h3>节点风格</h3><div className="sixu-style-grid">{MIND_STYLES.map((s)=><button type="button" key={s.id} aria-pressed={(draft.style??"card")===s.id} title={s.description} onClick={()=>patch({style:s.id})}>{s.name}</button>)}</div>
          <details className="sixu-appearance-advanced"><summary>布局与线条</summary>
            <label>结构<select aria-label="样式布局" value={draft.layout??"right"} onChange={(e)=>patch({layout:e.target.value as MindNode["layout"]})}>{MIND_LAYOUTS.map((l)=><option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
            <label>间距<select aria-label="导图间距" value={draft.density??"comfortable"} onChange={(e)=>patch({density:e.target.value as MindNode["density"]})}><option value="compact">紧凑</option><option value="comfortable">舒适</option><option value="roomy">宽松</option></select></label>
            <label>分支线<select aria-label="分支线型" value={draft.branchLine??"auto"} onChange={(e)=>patch({branchLine:e.target.value==="auto"?undefined:e.target.value as MindNode["branchLine"]})}><option value="auto">跟随样式</option><option value="curve">柔和曲线</option><option value="orthogonal">直角折线</option><option value="straight">直线</option></select></label>
            <label>分支配色<select aria-label="分支配色方式" value={draft.colorMode??"branch"} onChange={(e)=>patch({colorMode:e.target.value as MindNode["colorMode"]})}><option value="branch">多彩分支</option><option value="single">统一色系</option></select></label>
          </details>
          <label className="sixu-uniform-colors"><input type="checkbox" checked={uniform} onChange={(e)=>setUniform(e.target.checked)}/>同时替换手动设置的节点颜色</label>
        </section>
        <section className="sixu-appearance-preview" style={{background:theme.paper,color:theme.text}} aria-label="当前导图样式预览">
          <div className="sixu-preview-caption"><span>效果预览</span><strong>{theme.name} · {MIND_STYLES.find((s)=>s.id===(draft.style??"card"))!.name}</strong><p>{theme.description}</p></div>
          <DiagramPreview svg={preview} label="当前导图的样式预览"/>
          <small>预览展示部分主题，应用后作用于整张导图</small>
        </section>
      </div>
      <footer><span>应用后自动保存，也可以撤销</span><div><button type="button" onClick={()=>dialog.current?.close()}>取消</button><button type="button" className="knowledge-primary" onClick={apply}>应用到导图</button></div></footer>
    </dialog>
  </>;
}
