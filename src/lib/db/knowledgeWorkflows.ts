import type { Memo } from "@/types";
import { createId, nowIso } from "../dates";
import { NOTE_TEMPLATES, weeklyNoteContent } from "../knowledgeTemplates";
import { withAtomicTransaction } from "./client";
import { createMemo } from "./memos";
import { fetchDailyReflections } from "./moments";
import { createTaskWithinTransaction, fetchTasks } from "./tasks";
import { notifyKnowledgeChanged, requireKnowledgeOwner } from "./knowledge";

export async function createNoteTemplate(id:string):Promise<Memo> {
  const template=NOTE_TEMPLATES.find((t)=>t.id===id);if(!template)throw new Error("模板不存在");
  if(id!=="weekly")return createMemo(template.content,template.name,"markdown","note");
  const memo=await withAtomicTransaction(async(db)=>{
    const generated=weeklyNoteContent(await fetchTasks(false,db),await fetchDailyReflections(db)),now=nowIso();
    const memo:Memo={id:createId(),kind:"note",title:generated.title,content:generated.content,format:"markdown",pinned:0,archived:0,created_at:now,updated_at:now};
    await db.execute("INSERT INTO memos(id,title,content,kind,format,created_at,updated_at) VALUES($1,$2,$3,'note','markdown',$4,$4)",[memo.id,memo.title,memo.content,now]);
    for(const taskId of generated.taskIds)await db.execute("INSERT INTO knowledge_links(id,source_kind,source_id,target_kind,target_id,created_at) VALUES($1,'memo',$2,'task',$3,$4)",[createId(),memo.id,taskId,now]);
    return memo;
  });notifyKnowledgeChanged();return memo;
}
export async function createTasksFromNote(noteId:string,titles:string[],projectId:string|null) {
  if(titles.length>50)throw new Error("每次最多转换 50 条待办");
  const result=await withAtomicTransaction(async(db)=>{
    await requireKnowledgeOwner(db,"memo",noteId);if(projectId)await requireKnowledgeOwner(db,"project",projectId);
    const existing=await db.select<{title:string}[]>("SELECT t.title FROM tasks t JOIN knowledge_links l ON (l.target_kind='task' AND l.target_id=t.id AND l.source_kind='memo' AND l.source_id=$1) OR (l.source_kind='task' AND l.source_id=t.id AND l.target_kind='memo' AND l.target_id=$1) WHERE t.deleted_at IS NULL",[noteId]);
    const seen=new Set(existing.map((t)=>t.title)),tasks=[];
    for(const raw of titles){const title=raw.trim().slice(0,200);if(!title||seen.has(title))continue;seen.add(title);const task=await createTaskWithinTransaction({title,project_id:projectId},db);tasks.push(task);await db.execute("INSERT INTO knowledge_links(id,source_kind,source_id,target_kind,target_id,created_at) VALUES($1,'memo',$2,'task',$3,$4)",[createId(),noteId,task.id,nowIso()]);}
    return tasks;
  });notifyKnowledgeChanged();return result;
}
