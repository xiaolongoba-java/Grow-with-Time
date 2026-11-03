import { useEffect, useRef, useState } from "react";
import type { KnowledgeAsset, KnowledgeKind } from "@/types";
import { fetchKnowledgeAssets } from "@/lib/db/knowledge";
import { KNOWLEDGE_CHANGED } from "@/lib/knowledge";

export function useNoteAssets(kind: KnowledgeKind, id: string | null) {
  const [assets, setAssets] = useState<KnowledgeAsset[]>([]);
  const [error, setError] = useState("");
  useEffect(() => { let alive = true; setAssets([]); setError(""); if (!id) return;
    const refresh = () => { void fetchKnowledgeAssets(kind, id).then((a) => { if (alive) { setAssets(a); setError(""); } }).catch(() => { if (alive) setError("图片加载失败，请重新打开笔记"); }); };
    refresh(); window.addEventListener(KNOWLEDGE_CHANGED, refresh); return () => { alive = false; window.removeEventListener(KNOWLEDGE_CHANGED, refresh); };
  }, [kind,id]); return { assets, error };
}
export function ImagePreview({ image, onClose }: { image: { src: string; alt: string } | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null); const [zoom, setZoom] = useState(false);
  useEffect(() => { if (image) { setZoom(false); ref.current?.showModal(); } else ref.current?.close(); }, [image]);
  return <dialog ref={ref} className="sixu-image-preview" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <header><span>{image?.alt || "图片"}</span><div><button type="button" onClick={() => setZoom(!zoom)}>{zoom ? "适应窗口" : "原始尺寸"}</button><button type="button" onClick={onClose} aria-label="关闭图片预览">×</button></div></header>
    <div className={zoom ? "original" : "fitted"}>{image && <img src={image.src} alt={image.alt} />}</div>
  </dialog>;
}
