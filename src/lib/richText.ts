const ALLOWED_TAGS = new Set([
  "A", "B", "BLOCKQUOTE", "BR", "CODE", "DIV", "EM", "H1", "H2", "H3",
  "I", "LI", "OL", "P", "PRE", "S", "SPAN", "STRONG", "U", "UL",
  "IMG", "TABLE", "THEAD", "TBODY", "TR", "TH", "TD", "INPUT", "LABEL",
]);

export function sanitizeRichText(html: string): string {
  if (typeof DOMParser === "undefined") return html;
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  if (!root) return "";
  for (const element of [...root.querySelectorAll("*")]) {
    if (element.tagName === "IMG" && !/^[\w-]{1,100}$/.test(element.getAttribute("data-asset-id") ?? "")) { element.remove(); continue; }
    if (element.tagName === "INPUT" && element.getAttribute("type") !== "checkbox") { element.remove(); continue; }
    if (!ALLOWED_TAGS.has(element.tagName)) {
      element.replaceWith(...element.childNodes);
      continue;
    }
    for (const attribute of [...element.attributes]) {
      const keepHref = element.tagName === "A" && attribute.name === "href";
      const keepImage = element.tagName === "IMG" && ["data-asset-id", "alt"].includes(attribute.name);
      const keepCheckbox = element.tagName === "INPUT" && ["type", "checked"].includes(attribute.name);
      if (!keepHref && !keepImage && !keepCheckbox) element.removeAttribute(attribute.name);
    }
    if (element.tagName === "A") {
      const href = element.getAttribute("href")?.trim() ?? "";
      if (!/^(https?:|mailto:)/i.test(href)) element.removeAttribute("href");
      else {
        element.setAttribute("target", "_blank");
        element.setAttribute("rel", "noreferrer");
      }
    }
  }
  return root.innerHTML;
}

/** Keep portable backups from persisting active HTML in rich-text memos. */
export function sanitizeImportedMemoContent(
  content: string,
  format: string | null | undefined,
): string {
  return format === "richtext" ? sanitizeRichText(content) : content;
}

export function richTextToPlainText(html: string): string {
  if (typeof DOMParser === "undefined") return html.replace(/<[^>]*>/g, " ");
  return new DOMParser().parseFromString(html, "text/html").body.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

/** Preserve document hierarchy when converting rich text into a diagram outline. */
export function richTextToOutline(html: string): string {
  if (typeof DOMParser === "undefined") return richTextToPlainText(html);
  const body = new DOMParser().parseFromString(sanitizeRichText(html), "text/html").body;
  const lines: string[] = [];
  const visit = (node: Node, depth: number) => {
    if (node.nodeType === Node.TEXT_NODE) { const text = node.textContent?.trim(); if (text) lines.push(text); return; }
    if (!(node instanceof Element)) return;
    if (/^H[1-3]$/.test(node.tagName)) { lines.push("#".repeat(Number(node.tagName[1])) + " " + node.textContent?.trim()); return; }
    if (node.tagName === "LI") {
      const text = Array.from(node.childNodes).filter((n) => !(n instanceof Element && ["UL","OL"].includes(n.tagName))).map((n) => n.textContent).join("").trim();
      if (text) lines.push("  ".repeat(depth) + "- " + text);
      Array.from(node.children).filter((n) => ["UL","OL"].includes(n.tagName)).forEach((n) => visit(n, depth + 1)); return;
    }
    if (["UL","OL","DIV","BODY"].includes(node.tagName)) Array.from(node.childNodes).forEach((n) => visit(n, depth));
    else if (node.textContent?.trim()) lines.push(node.textContent.trim());
  };
  visit(body, 0); return lines.join("\n");
}
