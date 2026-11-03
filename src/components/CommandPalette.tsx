import { useEffect, useMemo, useRef, useState } from "react";
import { useAppStore } from "@/store/app";
import { AppIcon } from "@/components/AppIcon";
import { getSetting, searchLibrary, type LibrarySearchResult } from "@/lib/db";
import type { NavId } from "@/types";
import {
  HOTKEYS_CHANGED_EVENT,
  hotkeyActionById,
  isHotkeyEnabled,
  matchesAccelerator,
  resolveAccelerator,
} from "@/lib/hotkeys";

const destinations: { id: NavId; label: string }[] = [
  { id: "today", label: "打开今日" },
  { id: "inbox", label: "打开待办箱" },
  { id: "week", label: "打开周清单" },
  { id: "projects", label: "打开项目与模板" },
  { id: "growth", label: "打开成长目标" },
  { id: "daily-reflection", label: "打开今日拾光" },
  { id: "inspirations", label: "打开拾念箱" },
  { id: "notes", label: "打开笔记" },
  { id: "memos", label: "打开备忘录" },
  { id: "mind-maps", label: "打开思维导图" },
  { id: "flowcharts", label: "打开流程图" },
  { id: "moment-timeline", label: "打开时光线" },
  { id: "habits", label: "打开习惯" },
  { id: "ledger", label: "打开账本" },
  { id: "future-letters", label: "打开拾光变迁" },
  { id: "anniversaries", label: "打开纪念日" },
  { id: "reminders", label: "打开提醒" },
  { id: "review", label: "打开复盘" },
  { id: "toolbox", label: "打开工具箱" },
  { id: "settings", label: "打开设置" },
];

export function CommandPalette() {
  const tasks = useAppStore((state) => state.tasks);
  const setNav = useAppStore((state) => state.setNav);
  const selectTask = useAppStore((state) => state.selectTask);
  const addTask = useAppStore((state) => state.addTask);
  const openSearchTarget = useAppStore((state) => state.openSearchTarget);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<LibrarySearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const paletteHotkey = hotkeyActionById("command_palette");
  const [paletteBinding, setPaletteBinding] = useState({
    enabled: true,
    accelerator: paletteHotkey.defaultAccelerator,
  });

  useEffect(() => {
    const load = async () => {
      const [enabled, accelerator] = await Promise.all([
        getSetting(paletteHotkey.enabledKey),
        getSetting(paletteHotkey.acceleratorKey),
      ]);
      setPaletteBinding({
        enabled: isHotkeyEnabled(enabled),
        accelerator: resolveAccelerator(paletteHotkey, accelerator),
      });
    };
    void load();
    const onChanged = () => {
      void load();
    };
    window.addEventListener(HOTKEYS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(HOTKEYS_CHANGED_EVENT, onChanged);
  }, [paletteHotkey]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
      if (!paletteBinding.enabled) return;
      if (matchesAccelerator(event, paletteBinding.accelerator)) {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [paletteBinding]);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  useEffect(() => {
    const value = query.trim();
    if (!open || !value) { setResults([]); setSearching(false); return; }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void searchLibrary(value).then((found) => { if (!cancelled) setResults(found); })
        .catch(() => { if (!cancelled) setResults([]); })
        .finally(() => { if (!cancelled) setSearching(false); });
    }, 150);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [query, open]);

  const taskResults = useMemo(() => {
    if (query.trim()) return results;
    return tasks.filter((task) => !task.deleted_at).slice(0, 6).map((task): LibrarySearchResult => ({
      id: task.id, kind: "task", title: task.title, excerpt: task.description, date: task.due_date ?? "", archived: task.status === "completed",
    }));
  }, [query, tasks, results]);

  if (!open) return null;

  const close = () => {
    setOpen(false);
    setQuery("");
  };
  const openResult = (result: LibrarySearchResult) => {
    if (result.kind === "task") selectTask(result.id);
    else openSearchTarget({ kind: result.kind, id: result.id, nodeId: result.nodeId });
    close();
  };

  return (
    <div className="command-backdrop" onMouseDown={close}>
      <section
        className="command-palette"
        role="dialog"
        aria-label="命令面板"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="command-search">
          <AppIcon name="search" size={19} />
          <input
            ref={inputRef}
            value={query}
            placeholder="搜索任务、笔记、图表或拾念…"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || !query.trim() || searching) return;
              const first = taskResults[0];
              if (first) {
                openResult(first);
                return;
              }
              void addTask({ title: query.trim() });
              close();
            }}
          />
          <button type="button" className="page-close-btn" aria-label="关闭" onClick={close}>×</button>
        </div>

        {!query.trim() ? (
          <>
            <p className="command-label">快速前往</p>
            <div className="command-grid">
              {destinations.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setNav(item.id);
                    close();
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </>
        ) : null}

        <p className="command-label">{query.trim() ? "搜索结果" : "最近任务"}</p>
        <div className="command-results">
          {taskResults.map((task) => (
            <button
              key={task.id}
              type="button"
              onClick={() => openResult(task)}
            >
              <span>{task.kind === "task" ? "○" : task.kind === "memo" ? "▤" : "✦"}</span>
              <strong>{task.title}</strong>
              <small>{task.label ?? (task.kind === "task" ? "任务" : task.kind === "memo" ? "备忘" : "拾念")}{task.archived ? " · 已归档" : ""}</small>
            </button>
          ))}
          {!taskResults.length && query.trim() && !searching ? (
            <button
              type="button"
              onClick={() => {
                void addTask({ title: query.trim() });
                close();
              }}
            >
              ＋ 创建任务“{query.trim()}”
            </button>
          ) : null}
          {searching ? <p className="command-label">正在搜索…</p> : null}
        </div>
      </section>
    </div>
  );
}
