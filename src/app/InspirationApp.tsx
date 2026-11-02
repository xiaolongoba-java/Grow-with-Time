import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { InspirationCollectionPicker } from "@/components/InspirationCollectionBar";
import {
  createInspiration,
  ensureInspirationCollection,
  fetchInspirationCollections,
  fetchLastInspirationCollectionId,
  getSetting,
} from "@/lib/db";
import { displayAccelerator, hotkeyActionById, resolveAccelerator } from "@/lib/hotkeys";
import { emitDataChanged } from "@/lib/widgetRefresh";
import { useAppStore } from "@/store/app";
import type { InspirationCollection } from "@/types";

export function InspirationApp() {
  const bootstrap = useAppStore((state) => state.bootstrap);
  const theme = useAppStore((state) => state.settings.theme);
  const [content, setContent] = useState("");
  const [saved, setSaved] = useState(false);
  const [collections, setCollections] = useState<InspirationCollection[]>([]);
  const [collectionId, setCollectionId] = useState<string | null>(null);
  const [shortcutLabel, setShortcutLabel] = useState("Ctrl/⌘ + Shift + Space");
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { void bootstrap(); }, [bootstrap]);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => {
    const action = hotkeyActionById("inspiration");
    void getSetting(action.acceleratorKey).then((value) => {
      setShortcutLabel(displayAccelerator(resolveAccelerator(action, value)));
    });
  }, []);
  useEffect(() => {
    void Promise.all([fetchInspirationCollections(), fetchLastInspirationCollectionId()]).then(
      ([boxes, last]) => {
        setCollections(boxes);
        setCollectionId(last);
      },
    );
  }, []);
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen("inspiration:focus", () => inputRef.current?.focus()).then((fn) => { unlisten = fn; });
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") void getCurrentWebviewWindow().hide(); };
    window.addEventListener("keydown", onKey);
    return () => { unlisten?.(); window.removeEventListener("keydown", onKey); };
  }, []);

  const save = async () => {
    if (!content.trim()) return;
    await createInspiration(content, "inbox", collectionId);
    setContent("");
    setSaved(true);
    setCollections(await fetchInspirationCollections());
    void emitDataChanged("inspiration");
    window.setTimeout(() => { setSaved(false); void getCurrentWebviewWindow().hide(); }, 500);
  };

  return (
    <main className="inspiration-shell">
      <header>
        <div>
          <span>拾念</span>
          <strong>拾起一闪而过的灵感</strong>
        </div>
        <div className="inspiration-head-actions">
          <small>{shortcutLabel}</small>
          <button type="button" className="page-close-btn" aria-label="关闭" onClick={() => void getCurrentWebviewWindow().hide()}>×</button>
        </div>
      </header>
      <textarea
        ref={inputRef}
        autoFocus
        value={content}
        onChange={(event) => setContent(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            void save();
          }
        }}
        placeholder="现在想到了什么？#标签 或 @匣名"
      />
      <InspirationCollectionPicker
        collections={collections}
        value={collectionId}
        onChange={setCollectionId}
        onCreate={async (name) => {
          const box = await ensureInspirationCollection(name);
          setCollections(await fetchInspirationCollections());
          setCollectionId(box.id);
        }}
      />
      <footer>
        <span>{saved ? "已拾起" : "Enter 保存 · Shift+Enter 换行"}</span>
        <button type="button" onClick={() => void save()}>拾起</button>
      </footer>
    </main>
  );
}
