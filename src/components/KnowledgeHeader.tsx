import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { AppIcon } from "@/components/AppIcon";
import { useAppStore } from "@/store/app";
import type { NavId } from "@/types";

import { KnowledgeLibraryButton } from "./KnowledgeLibrary";

const destinations = [
  { id: "notes", label: "笔记" },
  { id: "memos", label: "备忘录" },
  { id: "mind-maps", label: "思维导图" },
  { id: "flowcharts", label: "流程图" },
] as const;

// Module buttons save first. Other routes (for example the command palette)
// use the app's existing navigation guard so a draft is never silently lost.
export function useWritingExitGuard(dirty: boolean, pending: RefObject<boolean>) {
  const changes = useRef(dirty);
  changes.current = dirty;
  useEffect(() => {
    const guard = () => !pending.current && (!changes.current || window.confirm("还有未保存的内容，确定放弃修改并离开吗？"));
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (changes.current || pending.current) { event.preventDefault(); event.returnValue = ""; }
    };
    useAppStore.getState().setNavigationGuard(guard);
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      if (useAppStore.getState().navigationGuard === guard) useAppStore.getState().setNavigationGuard(null);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [pending]);
  return () => { changes.current = false; };
}

export function KnowledgeHeader({ active, beforeNavigate, disabled = false }: {
  active: "notes" | "memos";
  beforeNavigate?: () => Promise<boolean>;
  disabled?: boolean;
}) {
  const setNav = useAppStore((state) => state.setNav);
  const navigating = useRef(false);
  const navigate = async (destination: NavId) => {
    if (disabled || navigating.current || destination === active) return;
    navigating.current = true;
    try {
      if (!beforeNavigate || await beforeNavigate()) setNav(destination);
    } finally { navigating.current = false; }
  };
  return <header className="knowledge-header">
    <div className="knowledge-header-brand">
      <button type="button" className="knowledge-back" aria-label="返回日进" title="返回日进" disabled={disabled} onClick={() => void navigate("today")}>←</button>
      <AppIcon name="layers" size={19} /><strong>思序笔记</strong>
    </div>
    <nav className="knowledge-header-tabs" aria-label="思序笔记模块">
      {destinations.map((item) => <button key={item.id} type="button" aria-current={active === item.id ? "page" : undefined} disabled={disabled} onClick={() => void navigate(item.id)}>{item.label}</button>)}
    </nav>
    <KnowledgeLibraryButton beforeOpen={beforeNavigate} /><span className="knowledge-local"><span aria-hidden="true" />本地保存</span>
  </header>;
}

export function KnowledgeActions({ children, label = "更多操作" }: { children: ReactNode; label?: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) ref.current.open = false;
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && ref.current?.open) {
        ref.current.open = false;
        ref.current.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", dismiss); document.removeEventListener("keydown", escape); };
  }, []);
  return <details className="knowledge-actions" ref={ref}>
    <summary aria-label={label} title={label}>•••</summary>
    <div onClick={(event) => { if ((event.target as Element).closest("button:not(:disabled)") && ref.current) ref.current.open = false; }}>{children}</div>
  </details>;
}
