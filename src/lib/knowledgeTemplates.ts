import type { DailyReflection, FlowGraph, MindNode, Task } from "@/types";
import { createId, startOfWeek, todayDateString } from "./dates";
import { localDateKey } from "./growth";
import { outlineToMindMap } from "./diagramEditing";

export const NOTE_TEMPLATES = [
  {id:"meeting",name:"会议纪要",description:"议题、结论与明确的下一步",content:"## 会议信息\n\n- 日期：\n- 参与人：\n- 目标：\n\n## 讨论要点\n\n| 议题 | 结论 |\n| --- | --- |\n|  |  |\n\n## 行动清单\n\n- [ ] 明确下一步与负责人\n- [ ] 确认截止日期\n\n## 待跟进\n\n"},
  {id:"reading",name:"读书笔记",description:"摘录之外，留一点自己的理解",content:"## 书籍信息\n\n- 书名：\n- 作者：\n\n## 核心观点\n\n## 让我停下来的句子\n\n> 写下摘录\n\n## 我的理解\n\n## 可以实践的事\n\n- [ ] 试着用到生活或工作中\n"},
  {id:"project",name:"项目计划",description:"从目标走到可执行的步骤",content:"## 目标与验收标准\n\n## 范围\n\n### 本次要做\n\n### 暂时不做\n\n## 里程碑\n\n| 阶段 | 交付物 | 时间 |\n| --- | --- | --- |\n| 准备 |  |  |\n| 执行 |  |  |\n| 验收 |  |  |\n\n## 行动清单\n\n- [ ] 梳理需求\n- [ ] 制定计划\n\n## 风险与应对\n"},
  {id:"weekly",name:"本周复盘",description:"带入日进完成记录与拾光日志",content:"## 本周完成\n\n自动引用本周已完成的任务。\n\n## 拾光记录\n\n收集本周的收获与高光时刻。\n\n## 经验与下周计划\n"},
];
export const MAP_TEMPLATES = [
  {id:"project-map",name:"项目拆解",description:"目标、阶段、资源与风险",content:"## 目标\n- 验收标准\n## 阶段\n- 准备\n- 执行\n- 验收\n## 资源\n- 人员\n- 时间\n## 风险\n- 应对方案"},
  {id:"reading-map",name:"知识框架",description:"从概念连接到自己的理解",content:"## 核心概念\n- 定义\n- 例子\n## 关键问题\n- 原因\n- 影响\n## 我的理解\n- 应用场景\n- 待验证的问题"},
  {id:"brainstorm-map",name:"灵感发散",description:"先展开可能，再找到方向",content:"## 正在思考\n- 想解决的问题\n- 已知的线索\n## 换个角度\n- 用户怎么看\n- 还能怎样做\n## 大胆假设\n- 一个新点子\n- 一个小实验\n## 下一步\n- 最想验证的事\n- 可以立即开始"},
  {id:"life-map",name:"生活计划",description:"给工作之外的自己留点空间",content:"## 身体与健康\n- 好好吃饭\n- 规律运动\n## 学习与成长\n- 读一本书\n- 学一个技能\n## 关系与陪伴\n- 联系老朋友\n- 陪伴家人\n## 留给自己\n- 去一个新地方\n- 记录小确幸"},
  {id:"study-map",name:"学习路线",description:"从基础到实践，逐步搭建能力",content:"## 打好基础\n- 核心概念\n- 必备知识\n## 建立方法\n- 练习与反馈\n- 整理错题\n## 动手实践\n- 完成一个小项目\n- 记录解决过程\n## 回顾与迁移\n- 讲给别人听\n- 应用到新场景"},
];
export const FLOW_TEMPLATES = [
  {id:"approval",name:"审批流程",description:"提交、审核、通过或退回",content:"提交申请 → 审核 → 通过 / 退回修改"},
  {id:"troubleshoot",name:"问题排查",description:"复现、定位、修复和验证",content:"发现问题 → 复现 → 定位与修复 → 验证结果"},
];
const mapAppearances: Record<string, Partial<MindNode>> = {
  "project-map": { theme:"ink", style:"outline", layout:"down" },
  "reading-map": { theme:"lilac", style:"branch", layout:"balanced" },
  "brainstorm-map": { theme:"apricot", style:"pill", layout:"balanced", density:"roomy" },
  "life-map": { theme:"rose", style:"pill", layout:"balanced" },
  "study-map": { theme:"forest", style:"branch", layout:"right" },
};
export function templateMindMap(id:string) {const t=MAP_TEMPLATES.find((t)=>t.id===id);if(!t)throw new Error("模板不存在");return {...outlineToMindMap(t.content,t.name),...mapAppearances[id]};}
export function templateFlowchart(id:string):{title:string;graph:FlowGraph} {
  const t=FLOW_TEMPLATES.find((t)=>t.id===id);if(!t)throw new Error("模板不存在");const ids=Array.from({length:5},createId);
  const labels=id==="approval"?["提交申请","审核是否通过","审批完成","修改申请","重新提交"]:["发现问题","是否可以复现","记录结果","定位并修复","回归验证"];
  return {title:t.name,graph:{nodes:ids.map((key,i)=>({id:key,kind:i===0?"start":i===1?"decision":i===2?"end":"process",label:labels[i],x:i<3?80:360,y:i<3?70+i*150:220+(i-3)*150})),edges:[{id:createId(),from:ids[0],to:ids[1],route:"orthogonal"},{id:createId(),from:ids[1],to:ids[2],label:id==="approval"?"通过":"无法复现",route:"orthogonal"},{id:createId(),from:ids[1],to:ids[3],label:id==="approval"?"需修改":"可复现",route:"orthogonal"},{id:createId(),from:ids[3],to:ids[4],route:"orthogonal"},{id:createId(),from:ids[4],to:id==="approval"?ids[1]:ids[2],route:"orthogonal"}]}};
}
const plainLine=(s:string)=>s.replace(/[\r\n]+/g," ").replace(/([\\`*_[\]<>])/g,"\\$1");
export function weeklyNoteContent(tasks:Task[],reflections:DailyReflection[],today=todayDateString()) {
  const start=startOfWeek(today);
  const completed=tasks.filter((t)=>!t.deleted_at&&t.status==="completed"&&t.completed_at&&localDateKey(new Date(t.completed_at))>=start&&localDateKey(new Date(t.completed_at))<=today);
  const days=reflections.filter((r)=>r.reflection_date>=start&&r.reflection_date<=today).sort((a,b)=>a.reflection_date.localeCompare(b.reflection_date));
  const content=[`记录范围：${start} 至 ${today}`,"## 本周完成",completed.length?completed.map((t)=>`- [x] ${plainLine(t.title)}`).join("\n"):"本周还没有完成记录。","## 拾光记录",days.length?days.map((r)=>`### ${r.reflection_date}\n\n${[r.harvest&&"收获："+plainLine(r.harvest),r.highlight&&"高光："+plainLine(r.highlight),r.mood&&"心情："+plainLine(r.mood),r.tomorrow_note&&"下一步："+plainLine(r.tomorrow_note)].filter(Boolean).join("\n\n")}`).join("\n\n"):"本周还没有拾光日志。","## 这一周学到什么","## 下周想做的事","- [ ] 写下一件重要的事"].join("\n\n");
  return {title:`本周复盘 · ${start}`,content,taskIds:completed.map((t)=>t.id)};
}
