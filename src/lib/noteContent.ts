import type { KnowledgeAsset, Memo } from "@/types";
import { SAFE_IMAGE_MIMES } from "./knowledge";
import { sanitizeRichText } from "./richText";

export const escapeHtml = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
export const assetUrl = (id: string) => "sixu-asset:" + id;
/** Insert a block without Chromium flattening pre/table markup into inline spans. */
export function insertNoteBlock(editor: HTMLElement, markup: string, caret: Range | null): Range {
  const range = caret?.cloneRange() ?? document.createRange();
  if (!caret || !editor.contains(range.startContainer) || !editor.contains(range.endContainer)) {
    range.selectNodeContents(editor); range.collapse(false);
  }
  range.deleteContents();
  const anchor = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
  const boundary = anchor?.closest("td,th") ?? editor;
  let top = range.startContainer;
  while (top !== boundary && top.parentNode !== boundary) top = top.parentNode!;
  let tail: DocumentFragment | null = null;
  if (top instanceof Element && top !== boundary) {
    const remainder = range.cloneRange(); remainder.setEndAfter(top); tail = remainder.extractContents();
    range.setStartAfter(top); range.collapse(true);
  }
  const template = document.createElement("template"); template.innerHTML = markup;
  const last = template.content.lastChild;
  range.insertNode(template.content);
  if (last) {
    if (tail?.textContent?.trim() || tail?.querySelector("img,input,table")) last.after(tail!);
    range.selectNodeContents(last); range.collapse(false);
  }
  editor.focus(); const selection = window.getSelection(); selection?.removeAllRanges(); selection?.addRange(range);
  return range.cloneRange();
}
export function renderRichNote(content: string, assets: KnowledgeAsset[], editing = false): string {
  const doc = new DOMParser().parseFromString(sanitizeRichText(content), "text/html");
  doc.querySelectorAll<HTMLImageElement>("img[data-asset-id]").forEach((image) => {
    const asset = assets.find((a) => a.id === image.dataset.assetId && SAFE_IMAGE_MIMES.has(a.mime));
    if (asset) image.src = asset.data_url;
    else image.alt = (image.alt || "图片") + "（附件未找到）";
  });
  doc.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((input) => { input.disabled = !editing; input.setAttribute("contenteditable", "false"); });
  return doc.body.innerHTML;
}
export function noteHeadings(content: string, format: Memo["format"]) {
  if (format === "richtext") return Array.from(new DOMParser().parseFromString(content, "text/html").querySelectorAll("h1,h2,h3")).map((h, index) => ({ text: h.textContent || "无标题", level: Number(h.tagName[1]), index, offset: 0 }));
  const result: { text: string; level: number; index: number; offset: number }[] = []; let offset = 0, fence = false;
  for (const line of content.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const match = !fence && /^(#{1,6})\s+(.+)$/.exec(line);
    if (match) result.push({ text: match[2].replace(/[*`]/g, ""), level: match[1].length, index: result.length, offset });
    offset += line.length + 1;
  } return result;
}
export type NoteBlock = "heading" | "table" | "code" | "todo" | "quote" | "image";
export const NOTE_BLOCKS: { id: NoteBlock; label: string; hint: string }[] = [
  { id: "heading", label: "标题", hint: "划分章节" }, { id: "table", label: "表格", hint: "整理信息" },
  { id: "code", label: "代码块", hint: "保留缩进" }, { id: "todo", label: "待办清单", hint: "记录下一步" },
  { id: "quote", label: "引用", hint: "留下一段话" }, { id: "image", label: "图片", hint: "插入本地图片" },
];
export function blockMarkup(block: Exclude<NoteBlock, "image">, format: Memo["format"]) {
  const rich = { heading: "<h2>章节标题</h2><p><br></p>", table: "<table><thead><tr><th>项目</th><th>说明</th></tr></thead><tbody><tr><td>内容</td><td>内容</td></tr><tr><td><br></td><td><br></td></tr></tbody></table><p><br></p>", code: "<pre><code>在这里输入代码</code></pre><p><br></p>", todo: '<p><label><input type="checkbox"> 待办事项</label></p><p><br></p>', quote: "<blockquote>写下引用</blockquote><p><br></p>" };
  const md = { heading: "## 章节标题\n\n", table: "| 项目 | 说明 |\n| --- | --- |\n| 内容 | 内容 |\n\n", code: "```\n在这里输入代码\n```\n\n", todo: "- [ ] 待办事项\n", quote: "> 写下引用\n\n" };
  return format === "richtext" ? rich[block] : md[block];
}
export function imageMarkup(asset: KnowledgeAsset, format: Memo["format"]) {
  return format === "richtext" ? `<p><img data-asset-id="${escapeHtml(asset.id)}" src="${asset.data_url}" alt="${escapeHtml(asset.name)}"></p><p><br></p>` : `\n![${asset.name.replace(/[\[\]\r\n]/g, " ")}](${assetUrl(asset.id)})\n`;
}
export function noteChecklist(content: string, format: Memo["format"]): string[] {
  if (format === "markdown") return content.split(/\r?\n/).filter((line) => /^\s*[-*+] \[ \] /.test(line)).map((line) => line.replace(/^\s*[-*+] \[ \] /, "").trim()).filter(Boolean);
  const doc = new DOMParser().parseFromString(content, "text/html");
  return Array.from(doc.querySelectorAll('input[type="checkbox"]:not([checked])')).map((box) => box.closest("label,li,p")?.textContent?.trim() ?? "").filter(Boolean);
}
