// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { unzipSync, strFromU8 } from "fflate";
import type { KnowledgeAsset, Memo, Task, DailyReflection, FlowGraph } from "@/types";
import { sanitizeRichText } from "./richText";
import { blockMarkup, insertNoteBlock, noteChecklist, noteHeadings, renderRichNote } from "./noteContent";
import { noteBundle } from "./knowledgeExport";
import { autoLayoutFlow, alignFlowNodes, flowConnector } from "./diagramLayout";
import { layoutMindMap, parseMindNode } from "./mindMap";
import { parseFlowGraph } from "./flowchart";
import { templateFlowchart, templateMindMap, weeklyNoteContent } from "./knowledgeTemplates";

describe("sixu authoring and portable content",()=>{
  const asset:KnowledgeAsset={id:"picture",owner_kind:"memo",owner_id:"m",name:"../图片 #1%.png",mime:"image/png",size:1,data_url:"data:image/png;base64,YQ==",created_at:"now"};
  it("stores inert local image references and safe tables/checkboxes",()=>{
    const raw='<table><tr><td>内容</td></tr></table><img data-asset-id="picture" src="https://tracking.test" onerror="alert(1)"><img src="javascript:alert(1)"><label><input type="checkbox" checked onclick="bad()">完成</label><input type="password">';
    const clean=sanitizeRichText(raw);expect(clean).toContain('data-asset-id="picture"');expect(clean).toContain("<table>");expect(clean).toContain("checked");expect(clean).not.toMatch(/src=|onerror|onclick|password|javascript:/);
    const hydrated=renderRichNote(clean,[asset]);expect(hydrated).toContain(asset.data_url);expect(hydrated).toContain("disabled");expect(sanitizeRichText(hydrated)).not.toContain("data:image");
  });
  it("finds long-document headings without treating fenced code as headings",()=>{
    const content="# 标题\n```md\n## 不是标题\n```\n## 第二章\n";
    const headings=noteHeadings(content,"markdown");expect(headings.map((h)=>h.text)).toEqual(["标题","第二章"]);expect(content.slice(headings[1].offset)).toMatch(/^## 第二章/);
    expect(noteChecklist('- [ ] 跟进\n- [x] 完成\n- [ ] 确认',"markdown")).toEqual(["跟进","确认"]);
    expect(noteChecklist('<p><label><input type="checkbox">跟进</label></p><label><input type="checkbox" checked>完成</label>',"richtext")).toEqual(["跟进"]);
  });
  it("inserts consecutive blocks at the caret without flattening code or losing trailing text",()=>{
    const editor=document.createElement("div");editor.innerHTML="<p>前文后文</p>";document.body.append(editor);
    const range=document.createRange();range.setStart(editor.firstChild!.firstChild!,2);range.collapse(true);
    const next=insertNoteBlock(editor,blockMarkup("table","richtext"),range);
    insertNoteBlock(editor,blockMarkup("code","richtext"),next);
    expect(editor.querySelectorAll("table")).toHaveLength(1);expect(editor.querySelector("pre code")?.textContent).toBe("在这里输入代码");
    expect(editor.textContent).toMatch(/^前文.*在这里输入代码后文$/);expect(editor.querySelector("p table,p pre")).toBeNull();editor.remove();
  });
  it("packages relative images and safe filenames without losing attachment bytes",async()=>{
    const memo={id:"m",title:"分享笔记",format:"markdown",content:"## 正文\n![图片](sixu-asset:picture)"} as Memo;
    const files=unzipSync(await noteBundle(memo,[asset]));const attachment=Object.keys(files).find((k)=>k.startsWith("attachments/"))!;
    expect(attachment).not.toContain("../");expect(files[attachment]).toEqual(new Uint8Array([97]));
    const url=attachment.split("/").map(encodeURIComponent).join("/");
    expect(strFromU8(files["分享笔记.md"])).toContain(url);expect(strFromU8(files["index.html"])).toContain(url);expect(strFromU8(files["index.html"])).not.toContain("sixu-asset:");
  });
  it("preserves diagram styles and collapsed subtrees through serialization",()=>{
    const tree=templateMindMap("project-map");tree.children[0].collapsed=true;tree.children[0].color="#558877";
    const parsed=parseMindNode(JSON.stringify(tree));expect(parsed.children[0].children.length).toBeGreaterThan(0);
    const layout=layoutMindMap(parsed),root=layout.nodes.find((n)=>n.depth===0)!;expect(layout.nodes.some((n)=>n.x<root.x)).toBe(true);expect(layout.nodes.some((n)=>n.x>root.x)).toBe(true);
    expect(layout.nodes.some((n)=>n.node.id===parsed.children[0].children[0].id)).toBe(false);
    expect(()=>parseMindNode(JSON.stringify({...tree,color:"url(evil)"}))).toThrow();
  });
  it("lays out cycles and disconnected nodes without collisions or losing styles",()=>{
    const source=templateFlowchart("approval").graph;source.nodes.push({id:"isolated",kind:"process",label:"单独记录",x:0,y:0});source.theme="forest";
    const arranged=autoLayoutFlow(source);expect(arranged.theme).toBe("forest");expect(new Set(arranged.nodes.map((n)=>n.x+","+n.y)).size).toBe(arranged.nodes.length);expect(arranged.edges).toEqual(source.edges);expect(()=>parseFlowGraph(JSON.stringify(arranged))).not.toThrow();
    const aligned=alignFlowNodes(arranged,arranged.nodes.slice(0,3).map((n)=>n.id),"left");expect(new Set(aligned.nodes.slice(0,3).map((n)=>n.x)).size).toBe(1);
    const a=source.nodes[0],b=source.nodes[1];expect(flowConnector(a,b,{id:"e",from:a.id,to:b.id,route:"orthogonal",direction:"horizontal"}).d).toContain(" H ");
    const chain:FlowGraph={nodes:Array.from({length:200},(_,i)=>({id:String(i),label:String(i),kind:"process",x:0,y:0})),edges:Array.from({length:199},(_,i)=>({id:String(i),from:String(i),to:String(i+1)}))};expect(()=>parseFlowGraph(JSON.stringify(autoLayoutFlow(chain)))).not.toThrow();
  });
  it("builds a review from completed tasks and this week's Shiguang entries only",()=>{
    const tasks=[{id:"done",title:"完成设计",status:"completed",completed_at:"2026-11-03T03:00:00Z"},{id:"old",title:"上周",status:"completed",completed_at:"2026-10-20T03:00:00Z"},{id:"pending",title:"没完成",status:"pending"}] as Task[];
    const reflections=[{reflection_date:"2026-11-03",harvest:"学到新方法",highlight:"按时完成",mood:"平静"}] as DailyReflection[];
    const review=weeklyNoteContent(tasks,reflections,"2026-11-03");expect(review.taskIds).toEqual(["done"]);expect(review.content).toContain("学到新方法");expect(review.content).not.toContain("上周");expect(review.content).not.toContain("没完成");
  });
});
