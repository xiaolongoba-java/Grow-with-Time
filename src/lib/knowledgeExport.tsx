import { save } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { KnowledgeAsset, Memo } from "@/types";
import { escapeHtml, renderRichNote } from "./noteContent";
import { SAFE_IMAGE_MIMES } from "./knowledge";

export const exportName = (name: string) => name.replace(/[\\/:*?"<>|\x00-\x1f]/g,"-").replace(/[. ]+$/g,"").slice(0,100) || "思序笔记";
export function dataBytes(url: string) { return Uint8Array.from(atob(url.slice(url.indexOf(",")+1)),(c)=>c.charCodeAt(0)); }
const paperCss = `body{margin:0;color:#24354b;background:#fff;font-family:"Microsoft YaHei","PingFang SC",sans-serif;line-height:1.8;font-size:15px}main{max-width:760px;margin:40px auto;padding:0 30px}h1{font-size:30px;line-height:1.4;margin:0 0 28px}h2{font-size:23px;margin:28px 0 12px}h3{font-size:18px;margin:24px 0 10px}p{margin:12px 0}img{max-width:100%;height:auto;max-height:860px;object-fit:contain}table{border-collapse:collapse;width:100%;margin:20px 0}td,th{border:1px solid #d8e1e9;padding:8px 12px;overflow-wrap:anywhere}th{background:#f2f6fa}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f2f6fa;padding:16px;border-radius:8px}code{font-family:Consolas,monospace}blockquote{border-left:3px solid #7194b4;margin:16px 0;padding:6px 16px;background:#f6f8fb}a{color:#2878cf;overflow-wrap:anywhere}input{vertical-align:middle}hr{border:0;border-top:1px solid #d8e1e9;margin:28px 0}`;
export async function noteBodyHtml(memo: Pick<Memo,"content"|"format">, assets: KnowledgeAsset[], assetPaths?: Map<string,string>) {
  if (memo.format === "richtext") {
    const html = renderRichNote(memo.content,assets);
    if (!assetPaths) return html;
    const doc = new DOMParser().parseFromString(html,"text/html"); doc.querySelectorAll<HTMLImageElement>("img[data-asset-id]").forEach((img)=>{const path=assetPaths.get(img.dataset.assetId!);if(path)img.src=path;}); return doc.body.innerHTML;
  }
  const [{ createRoot }, { flushSync }] = await Promise.all([import("react-dom/client"), import("react-dom")]);
  const container = document.createElement("div"), root = createRoot(container);
  try {
    flushSync(() => root.render(<ReactMarkdown remarkPlugins={[remarkGfm]} urlTransform={(url)=>url.startsWith("sixu-asset:")?url:defaultUrlTransform(url)} components={{ img:({src,alt})=>{const a=assets.find((a)=>"sixu-asset:"+a.id===src&&SAFE_IMAGE_MIMES.has(a.mime)); return a?<img src={assetPaths?.get(a.id)??a.data_url} alt={alt||a.name}/>:<span>{alt||"外部图片未导出"}</span>;} }}>{memo.content}</ReactMarkdown>));
    return container.innerHTML;
  } finally { root.unmount(); }
}
export async function noteHtml(memo: Pick<Memo,"title"|"content"|"format">,assets:KnowledgeAsset[],paths?:Map<string,string>) {
  const body=await noteBodyHtml(memo,assets,paths);
  const attachments=assets.filter((a)=>!SAFE_IMAGE_MIMES.has(a.mime)||!memo.content.includes(a.id)).map((a)=>`<li><a download="${escapeHtml(a.name)}" href="${escapeHtml(paths?.get(a.id)??a.data_url)}">${escapeHtml(a.name)}</a></li>`).join("");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(memo.title)}</title><style>${paperCss}</style></head><body><main><h1>${escapeHtml(memo.title)}</h1>${body}${attachments?`<hr><h2>附件</h2><ul>${attachments}</ul>`:""}</main></body></html>`;
}
export async function noteBundle(memo: Memo, assets: KnowledgeAsset[]) {
  const { zipSync,strToU8 }=await import("fflate"); const files:Record<string,Uint8Array>={},paths=new Map<string,string>();
  for(const [i,a] of assets.entries()){const path="attachments/"+(i+1)+"-"+exportName(a.name);paths.set(a.id,path.split("/").map(encodeURIComponent).join("/"));files[path]=dataBytes(a.data_url);}
  files["index.html"]=strToU8(await noteHtml(memo,assets,paths));
  if(memo.format==="markdown") {let content=memo.content;for(const [id,path]of paths)content=content.replaceAll("sixu-asset:"+id,path);files[exportName(memo.title)+".md"]=strToU8(content);}
  files["说明.txt"]=strToU8("使用浏览器打开 index.html 阅读笔记。attachments 文件夹包含全部图片和附件，请与笔记一起移动。\n导出时间："+new Date().toISOString());
  return zipSync(files,{level:0});
}
export async function svgCanvas(svg:string) {
  const doc=new DOMParser().parseFromString(svg,"image/svg+xml"); const element=doc.documentElement;
  const width=Number(element.getAttribute("width")),height=Number(element.getAttribute("height"));
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)throw new Error("图表尺寸无效");
  const scale=Math.min(2,8192/width,8192/height,Math.sqrt(24_000_000/(width*height)));
  if(scale<.2)throw new Error("图表过大，请折叠分支后导出图片，或使用 SVG 保留完整图表");
  const url=URL.createObjectURL(new Blob([svg],{type:"image/svg+xml;charset=utf-8"}));
  try {const image=new Image();image.src=url;await image.decode();const canvas=document.createElement("canvas");canvas.width=Math.ceil(width*scale);canvas.height=Math.ceil(height*scale);const context=canvas.getContext("2d");if(!context)throw new Error("无法创建图片");context.drawImage(image,0,0,canvas.width,canvas.height);return canvas;}finally{URL.revokeObjectURL(url);}
}
export async function diagramBytes(svg:string,format:"png"|"pdf") {
  const canvas=await svgCanvas(svg);if(format==="png")return dataBytes(canvas.toDataURL("image/png"));
  const { jsPDF }=await import("jspdf");const ratio=canvas.width/canvas.height;
  const width=Math.min(2880,12000*ratio,Math.max(420,canvas.width*.5)),height=width/ratio;
  const pdf=new jsPDF({unit:"pt",format:[width,height],orientation:width>height?"landscape":"portrait",compress:true});
  pdf.addImage(canvas,"PNG",0,0,width,height);return new Uint8Array(pdf.output("arraybuffer"));
}
export async function notePdf(memo:Pick<Memo,"title"|"content"|"format">,assets:KnowledgeAsset[]) {
  const [{jsPDF},{toCanvas}]=await Promise.all([import("jspdf"),import("html-to-image")]);
  const frame=document.createElement("iframe");frame.setAttribute("sandbox","allow-same-origin");frame.style.cssText="position:fixed;left:-20000px;top:0;width:780px;height:1200px;border:0;";document.body.append(frame);
  try {
    const doc=frame.contentDocument!;doc.open();doc.write(await noteHtml(memo,assets));doc.close();await doc.fonts.ready;
    await Promise.all(Array.from(doc.images).map((img)=>img.decode().catch(()=>undefined)));
    const main=doc.querySelector("main")!;main.style.cssText="width:720px;max-width:none;margin:0;padding:0";
    const wrapper=doc.createElement("div");wrapper.style.cssText="width:720px;overflow:hidden;background:white;position:relative";main.replaceWith(wrapper);wrapper.append(main);
    const height=Math.ceil(main.getBoundingClientRect().height),pageHeight=990;
    if(height>100_000)throw new Error("笔记过长，请分篇导出或使用 HTML/压缩包");
    const base=main.getBoundingClientRect().top;
    const boundaries=Array.from(main.querySelectorAll("h1,h2,h3,p,li,tr,pre,blockquote,img")).map((el)=>Math.ceil(el.getBoundingClientRect().bottom-base)).sort((a,b)=>a-b);
    const pdf=new jsPDF({unit:"pt",format:"a4",compress:true});let offset=0,page=0;
    while(offset<height){let end=Math.min(height,offset+pageHeight);if(end<height){const safe=boundaries.filter((v)=>v>offset+pageHeight*.55&&v<=end).at(-1);if(safe)end=safe+2;}
      const slice=end-offset;wrapper.style.height=slice+"px";main.style.transform=`translateY(-${offset}px)`;
      const canvas=await toCanvas(wrapper,{width:720,height:slice,pixelRatio:2,skipFonts:true,backgroundColor:"#ffffff"});
      if(page++)pdf.addPage();pdf.addImage(canvas,"PNG",36,36,523.28,slice*523.28/720);offset=end;
    }
    return new Uint8Array(pdf.output("arraybuffer"));
  } finally {frame.remove();}
}
export async function saveKnowledgeExport(title:string,extension:string,generate:()=>Promise<Uint8Array>) {
  const path=await save({defaultPath:exportName(title)+"."+extension,filters:[{name:extension.toUpperCase(),extensions:[extension]}]});if(!path)return false;
  await writeFile(path,await generate());return true;
}
