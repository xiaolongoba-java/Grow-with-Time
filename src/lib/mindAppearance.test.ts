import { describe, expect, it } from "vitest";
import type { DiagramTheme, MindNode } from "@/types";
import { DIAGRAM_THEMES } from "./diagramLayout";
import { clearMindColors, contrastText, MIND_LAYOUTS, MIND_STYLES, mindMetrics, mindNodeVisual } from "./mindAppearance";
import { layoutMindMap, mindConnector, mindMapSvg, parseMindNode } from "./mindMap";
import { MAP_TEMPLATES, templateMindMap } from "./knowledgeTemplates";
import { DiagramHistory } from "./diagramEditing";
import { flowchartSvg, flowNodeVisual, parseFlowGraph } from "./flowchart";

const tree:MindNode={id:"r",text:"长期学习与生活计划",children:Array.from({length:5},(_,i)=>({id:"b"+i,text:i===2?"一段需要自动换行的较长中文主题，也应完整保存在文件中":"主题 "+i,children:Array.from({length:i+1},(_,j)=>({id:`c${i}-${j}`,text:"实践与思考 "+j,children:[]}))}))};
describe("mind map appearance",()=>{
  it("lays out variable-size topics without overlaps in every direction and density",()=>{
    for(const layout of MIND_LAYOUTS)for(const density of ["compact","comfortable","roomy"] as const){
      const root={...tree,layout:layout.id,density},result=layoutMindMap(root);
      expect(result.nodes).toHaveLength(21);
      for(const [i,a]of result.nodes.entries()){
        expect(a.x).toBeGreaterThanOrEqual(64);expect(a.y).toBeGreaterThanOrEqual(64);expect(a.x+a.width).toBeLessThan(result.width);
        for(const b of result.nodes.slice(i+1))expect(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y).toBe(true);
        if(a.parentId)expect(mindConnector(result.nodes.find((p)=>p.node.id===a.parentId)!,a,root)).not.toMatch(/NaN|undefined/);
      }
    }
  });
  it("keeps every appearance option through serialization, history and SVG export",()=>{
    for(const theme of Object.keys(DIAGRAM_THEMES) as DiagramTheme[])for(const style of MIND_STYLES){
      const root:MindNode={...tree,theme,style:style.id,layout:"balanced",density:"compact",branchLine:"straight",colorMode:"single"};
      const parsed=parseMindNode(JSON.stringify(root));expect(parsed).toEqual(root);
      const history=new DiagramHistory<MindNode>();history.reset(tree);history.push(parsed);expect(history.undo()).toEqual(tree);expect(history.redo()).toEqual(parsed);
      const svg=mindMapSvg(parsed);expect(svg).toContain(DIAGRAM_THEMES[theme].paper);expect(svg).toContain(DIAGRAM_THEMES[theme].text);expect(svg).not.toMatch(/NaN|undefined/);
      const n=parsed.children[0],v=mindNodeVisual(parsed,n,1,0);expect(svg).toContain(v.fill);expect(mindMetrics(n,1,parsed).height).toBeGreaterThan(40);
    }
  });
  it("preserves custom node colors until an explicit reset and rejects injected appearance values",()=>{
    const root:MindNode={...tree,color:"#f0d090",children:[{...tree.children[0],color:"#ffffff"}]};
    expect(mindNodeVisual({...root,theme:"midnight"},root.children[0],1,0).color).toBe("#ffffff");
    const reset=clearMindColors(root);expect(reset.color).toBeUndefined();expect(reset.children[0].color).toBeUndefined();expect(root.color).toBe("#f0d090");
    for(const field of ["theme","style","layout","density","branchLine","colorMode"])expect(()=>parseMindNode(JSON.stringify({...root,[field]:'url("x")'}))).toThrow();
    expect(()=>parseMindNode(JSON.stringify({...root,theme:"constructor"}))).toThrow();
    expect(contrastText("#ffffff")).toBe("#172333");expect(contrastText("#000000")).toBe("#ffffff");
  });
  it("provides styled templates and shares palette colors with flowchart exports",()=>{
    for(const template of MAP_TEMPLATES){const root=templateMindMap(template.id);expect(root.style).toBeTruthy();expect(()=>parseMindNode(JSON.stringify(root))).not.toThrow();}
    const graph={theme:"midnight" as const,nodes:[{id:"n",kind:"start" as const,x:20,y:20,label:"开始"}],edges:[]};
    expect(parseFlowGraph(JSON.stringify(graph))).toEqual(graph);const v=flowNodeVisual(graph,graph.nodes[0]);const svg=flowchartSvg(graph);expect(svg).toContain(v.fill);expect(svg).toContain(v.text);
  });
});
