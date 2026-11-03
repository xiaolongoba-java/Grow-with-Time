import { useEffect, useMemo, useRef, useState } from "react";
import type { Memo } from "@/types";
import { noteChecklist } from "@/lib/noteContent";
import { createTasksFromNote } from "@/lib/db/knowledgeWorkflows";
import { useAppStore } from "@/store/app";

export function NoteTasksDialog({memo,onClose,beforeCreate}:{memo:Memo;onClose:()=>void;beforeCreate:()=>Promise<boolean>}) {
  const ref=useRef<HTMLDialogElement>(null);const titles=useMemo(()=>[...new Set(noteChecklist(memo.content,memo.format))],[memo.content,memo.format]);
  const [selected,setSelected]=useState<string[]>(titles),[project,setProject]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");const lock=useRef(false);
  const projects=useAppStore((s)=>s.projects);
  useEffect(()=>{ref.current?.showModal();},[]);
  const create=async()=>{if(lock.current)return;lock.current=true;setBusy(true);try{if(!await beforeCreate()){setError("笔记尚未保存，请先完成保存");return;}const tasks=await createTasksFromNote(memo.id,selected,project||null);await useAppStore.getState().refreshAll();useAppStore.getState().setToast(tasks.length?`已创建 ${tasks.length} 项任务，并关联原笔记`:"所选待办已关联任务，无需重复创建");onClose();}catch(e){setError(e instanceof Error?e.message:"转换失败，请重试");}finally{lock.current=false;setBusy(false);}};
  return <dialog ref={ref} className="sixu-task-dialog" onClose={onClose} onCancel={(e)=>{if(busy)e.preventDefault();}}><header><div><small>从记录走向行动</small><h2>待办转任务</h2></div><button type="button" disabled={busy} onClick={onClose} aria-label="关闭待办转任务">×</button></header><p>选择需要跟进的事项。已从这篇笔记创建的同名任务会自动跳过。</p><section>{titles.map((title)=><label key={title}><input type="checkbox" checked={selected.includes(title)} disabled={busy} onChange={(e)=>setSelected((all)=>e.target.checked?[...all,title]:all.filter((t)=>t!==title))}/><span>{title}</span></label>)}{!titles.length&&<p>先在正文插入待办清单，写下尚未完成的事项。</p>}</section><label>所属项目<select aria-label="待办所属项目" value={project} onChange={(e)=>setProject(e.target.value)} disabled={busy}><option value="">暂不归入项目</option>{(projects??[]).filter((p)=>!p.archived).map((p)=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>{error&&<p role="alert">{error}</p>}<footer><span>{selected.length} 项已选</span><button type="button" className="knowledge-primary" disabled={busy||!selected.length||selected.length>50} onClick={()=>void create()}>{busy?"正在创建…":"创建任务"}</button></footer></dialog>;
}
