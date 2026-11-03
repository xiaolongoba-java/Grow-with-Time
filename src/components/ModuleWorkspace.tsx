import { lazy, Suspense, useEffect, useRef } from "react";
import { AppIcon } from "@/components/AppIcon";
import { workspaceModules } from "@/lib/moduleNavigation";
import { useAppStore } from "@/store/app";
import type { NavId } from "@/types";

const MomentsView = lazy(() => import("./MomentsView").then((m) => ({ default: m.MomentsView })));
const MomentsTimelineView = lazy(() => import("./MomentsTimelineView").then((m) => ({ default: m.MomentsTimelineView })));
const AnniversariesView = lazy(() => import("./AnniversariesView").then((m) => ({ default: m.AnniversariesView })));
const LedgerView = lazy(() => import("./LedgerView").then((m) => ({ default: m.LedgerView })));

function ModulePage({ nav }: { nav: NavId }) {
  if (nav === "moment-timeline") return <MomentsTimelineView />;
  if (nav === "anniversaries") return <AnniversariesView />;
  if (nav === "ledger" || nav === "ledger-budget") return <LedgerView mode={nav === "ledger-budget" ? "budget" : "ledger"} />;
  return <MomentsView mode={nav === "inspirations" ? "ideas" : nav === "future-letters" ? "letters" : "today"} />;
}

export function ModuleWorkspace({ moduleId }: { moduleId: "moments" | "ledger" }) {
  const nav = useAppStore((state) => state.nav);
  const setNav = useAppStore((state) => state.setNav);
  const module = workspaceModules[moduleId];
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    content.current?.querySelector(".main-workspace")?.scrollTo({ top: 0 });
  }, [nav]);

  return <section className={`module-workspace module-${moduleId}`} aria-label={`${module.label}工作台`}>
    <header className="module-header">
      <div className="module-header-brand">
        <button type="button" className="module-back" aria-label="返回日进" title="返回日进" onClick={() => setNav("today")}>←</button>
        <span className="module-brand-mark"><AppIcon name={module.icon} size={19} /></span>
        <strong>{module.label}</strong>
      </div>
      <nav className="module-header-tabs" aria-label={`${module.label}模块`}>
        {module.pages.map((page) => <button key={page.id} type="button" aria-current={nav === page.id ? "page" : undefined} onClick={() => setNav(page.id)}>{page.label}</button>)}
      </nav>
      <span className="module-header-caption">{moduleId === "moments" ? "把日子，慢慢收藏" : "看见每一笔生活"}</span>
    </header>
    <div className="module-workspace-body" ref={content}>
      <Suspense fallback={<div className="empty-state" role="status">正在打开{module.label}…</div>}>
        <ModulePage nav={nav} />
      </Suspense>
    </div>
  </section>;
}
