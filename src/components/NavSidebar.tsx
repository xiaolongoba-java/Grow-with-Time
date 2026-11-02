import { useMemo, useRef, useState } from "react";
import { useAppStore } from "@/store/app";
import { todayDateString } from "@/lib/dates";
import { parseNaturalInput } from "@/lib/nlp";
import { AppIcon, type AppIconName } from "@/components/AppIcon";
import { isActiveTask, isInboxTask } from "@/lib/tasks";
import { NotificationCenter } from "@/components/NotificationCenter";
import { toggleDesktopWidgets } from "@/lib/desktopWidgets";

type NavSidebarProps = {
  onCollapse?: () => void;
};

export function NavSidebar({ onCollapse }: NavSidebarProps) {
  const nav = useAppStore((s) => s.nav);
  const setNav = useAppStore((s) => s.setNav);
  const desktopWidgetMode = useAppStore((s) => s.settings.desktopWidgetMode);
  const desktopWidgetLayer = useAppStore((s) => s.settings.desktopWidgetLayer);
  const tasks = useAppStore((s) => s.tasks);
  const tags = useAppStore((s) => s.tags);
  const smartLists = useAppStore((s) => s.smartLists);
  const filter = useAppStore((s) => s.filter);
  const setFilter = useAppStore((s) => s.setFilter);
  const addTask = useAppStore((s) => s.addTask);
  const selectTask = useAppStore((s) => s.selectTask);
  const openCreateTask = useAppStore((s) => s.openCreateTask);
  const addTag = useAppStore((s) => s.addTag);
  const removeTag = useAppStore((s) => s.removeTag);
  const setActiveTag = useAppStore((s) => s.setActiveTag);
  const activeTagId = useAppStore((s) => s.activeTagId);
  const filterTagIds = useAppStore((s) => s.filter.tagIds);
  const saveSmartList = useAppStore((s) => s.saveSmartList);
  const applySmartList = useAppStore((s) => s.applySmartList);
  const removeSmartList = useAppStore((s) => s.removeSmartList);
  const [draft, setDraft] = useState("");
  const [tagName, setTagName] = useState("");
  const [hints, setHints] = useState<string[]>([]);
  const [momentsOpen, setMomentsOpen] = useState(["daily-reflection", "moment-timeline", "inspirations", "future-letters", "anniversaries"].includes(nav));
  const [moreOpen, setMoreOpen] = useState(["all", "habits", "reminders", "review", "memos", "projects", "toolbox"].includes(nav));
  const draftRef = useRef<HTMLInputElement>(null);

  const counts = useMemo(() => {
    const today = todayDateString();
    const roots = tasks.filter((t) => !t.parent_id);
    return {
      today: roots.filter(
        (t) =>
          isActiveTask(t) && ((t.due_date !== null && t.due_date <= today) || t.my_day_date === today || t.plan_date === today),
      ).length,
      inbox: roots.filter((t) => isInboxTask(t, today)).length,
      all: roots.filter((t) => isActiveTask(t) || t.status === "completed").length,
    };
  }, [tasks]);

  const onDraftChange = (value: string) => {
    setDraft(value);
    const parsed = parseNaturalInput(value);
    setHints(parsed.hints);
  };

  const createFromDraft = async () => {
    const parsed = parseNaturalInput(draft);
    if (!parsed.title) {
      draftRef.current?.focus();
      return;
    }
    const task = await addTask({
      title: parsed.title,
      ...parsed.draft,
    });
    setDraft("");
    setHints([]);
    if (task) selectTask(task.id, { edit: true });
  };

  return (
    <aside className="nav-side">
      <div className="nav-side-scroll">
      <div className="brand-row">
        <div className="brand-lockup">
          <span className="brand-mark" aria-hidden><AppIcon name="brand" size={18} /></span>
          <div>
            <h1>日进·拾光</h1>
            <span className="brand-caption">Grow with Time · 日有所进，时有所拾</span>
          </div>
        </div>
      </div>

      <input
        className="search-box"
        placeholder="搜索任务…"
        value={filter.keyword}
        onChange={(e) => setFilter({ keyword: e.target.value })}
      />

      <button type="button" className="btn-primary" onClick={openCreateTask}>
        + 新建任务
      </button>

      <div className="quick-add-row">
        <input
          ref={draftRef}
          className="quick-add-input"
          placeholder="明天下午3点 开会 p1"
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && draft.trim()) void createFromDraft();
          }}
        />
        <button
          type="button"
          className="btn-primary quick-add-save"
          disabled={!draft.trim()}
          onClick={() => void createFromDraft()}
        >
          保存
        </button>
      </div>
      {hints.length > 0 && (
        <div className="nlp-hints">
          {hints.map((h) => (
            <span key={h} className="chip">
              {h}
            </span>
          ))}
        </div>
      )}

      <div className="nav-section-label">日进</div>
      {(
        [
          ["today", "今日", counts.today, "today"],
          ["inbox", "待办箱", counts.inbox, "inbox"],
          ["week", "周清单", null, "review"],
        ] as const
      ).map(([id, label, count, icon]) => (
        <button
          key={id}
          type="button"
          className={`nav-item ${nav === id ? "active" : ""}`}
          onClick={() => setNav(id)}
        >
          <span className="nav-item-label"><AppIcon name={icon as AppIconName} size={17} />{label}</span>
          {count !== null ? <span className="nav-count">{count}</span> : null}
        </button>
      ))}

      <button
        type="button"
        className={`nav-item ${nav === "growth" ? "active" : ""}`}
        onClick={() => setNav("growth")}
      >
        <span className="nav-item-label"><AppIcon name="sparkle" size={17} />成长</span>
      </button>
      <button
        type="button"
        className={`nav-item ${nav === "toolbox" ? "active" : ""}`}
        onClick={() => setNav("toolbox")}
      >
        <span className="nav-item-label"><AppIcon name="layers" size={17} />工具箱</span>
      </button>
      <div className="nav-section-label">观流账本</div>
      <button type="button" className={`nav-item ${nav === "ledger" ? "active" : ""}`} onClick={() => setNav("ledger")}>
        <span className="nav-item-label"><AppIcon name="wallet" size={17} />收支总览</span>
      </button>
      <button type="button" className={`nav-item ${nav === "ledger-budget" ? "active" : ""}`} onClick={() => setNav("ledger-budget")}>
        <span className="nav-item-label"><AppIcon name="budget" size={17} />预算</span>
      </button>
      <div className="nav-section-label">拾光</div>
      <button type="button" className={`nav-item nav-group-trigger ${["daily-reflection", "moment-timeline", "inspirations", "future-letters", "anniversaries"].includes(nav) ? "active" : ""}`} aria-expanded={momentsOpen} onClick={() => { setMomentsOpen((value) => !value); if (!["daily-reflection", "moment-timeline", "inspirations", "future-letters", "anniversaries"].includes(nav)) setNav("daily-reflection"); }}>
        <span className="nav-item-label"><AppIcon name="sparkle" size={17} />拾光</span><span className="nav-group-chevron">{momentsOpen ? "−" : "+"}</span>
      </button>
      {momentsOpen ? <div className="nav-subgroup">
      {(
        [
          ["daily-reflection", "今日拾光", "today"],
          ["moment-timeline", "时光线", "review"],
          ["inspirations", "拾念箱", "memo"],
          ["future-letters", "拾光变迁", "review"],
          ["anniversaries", "纪念日", "heart"],
        ] as const
      ).map(([id, label, icon]) => (
        <button key={id} type="button" className={`nav-item ${nav === id ? "active" : ""}`} onClick={() => setNav(id)}>
          <span className="nav-item-label"><AppIcon name={icon} size={17} />{label}</span>
        </button>
      ))}
      </div> : null}

      <button type="button" className="nav-more-trigger" aria-expanded={moreOpen} onClick={() => setMoreOpen((value) => !value)}><span>更多</span><span>{moreOpen ? "收起" : "展开"}</span></button>
      {moreOpen ? <div className="nav-more-content">
      <NotificationCenter />
      <button type="button" className={`nav-item ${nav === "all" ? "active" : ""}`} onClick={() => setNav("all")}>
        <span className="nav-item-label"><AppIcon name="layers" size={17} />全部任务</span><span className="nav-count">{counts.all}</span>
      </button>
      {(
        [
          ["habits", "习惯", "heart"],
          ["reminders", "提醒", "timer"],
          ["review", "复盘", "review"],
        ] as const
      ).map(([id, label, icon]) => (
        <button key={id} type="button" className={`nav-item ${nav === id ? "active" : ""}`} onClick={() => setNav(id)}>
          <span className="nav-item-label"><AppIcon name={icon} size={17} />{label}</span>
        </button>
      ))}
      <button
        type="button"
        className={`nav-item ${nav === "memos" ? "active" : ""}`}
        onClick={() => setNav("memos")}
      >
        <span className="nav-item-label"><AppIcon name="memo" size={17} />备忘录</span>
      </button>
      <button
        type="button"
        className={`nav-item ${nav === "projects" ? "active" : ""}`}
        onClick={() => setNav("projects")}
      >
        <span className="nav-item-label">
          <AppIcon name="layers" size={17} />
          项目与模板
        </span>
      </button>

      <div className="nav-section-label">标签与筛选</div>
      <div style={{ display: "flex", gap: 6 }}>
        <input
          className="field"
          placeholder="新标签"
          value={tagName}
          onChange={(e) => setTagName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && tagName.trim()) {
              void addTag(tagName.trim());
              setTagName("");
            }
          }}
        />
      </div>
      {tags.map((tag) => (
        <button
          key={tag.id}
          type="button"
          className={`nav-item ${filterTagIds.includes(tag.id) || activeTagId === tag.id ? "active" : ""}`}
          onClick={() => setActiveTag(tag.id)}
          onContextMenu={(e) => {
            e.preventDefault();
            if (window.confirm(`删除标签「${tag.name}」？`)) void removeTag(tag.id);
          }}
        >
          <span className="nav-item-label" style={{ color: tag.color }}><AppIcon name="tag" size={16} />{tag.name}</span>
        </button>
      ))}

      <div className="nav-section-label">智能列表</div>
      <button
        type="button"
        className="btn-ghost"
        onClick={() => {
          const name = window.prompt("智能列表名称");
          if (name?.trim()) void saveSmartList(name.trim());
        }}
      >
        保存当前筛选
      </button>
      {smartLists.map((list) => (
        <button
          key={list.id}
          type="button"
          className="nav-item"
          onClick={() => applySmartList(list.id)}
          onContextMenu={(e) => {
            e.preventDefault();
            if (window.confirm("删除该智能列表？")) void removeSmartList(list.id);
          }}
        >
          <span>{list.name}</span>
        </button>
      ))}
      </div> : null}
      </div>
      <footer className="nav-side-footer" aria-label="全局工具">
        <button type="button" className={nav === "settings" ? "active" : ""} onClick={() => setNav("settings")}><AppIcon name="settings" size={17} />设置</button>
        <button type="button" className={nav === "trash" ? "active" : ""} onClick={() => setNav("trash")}><AppIcon name="trash" size={17} />回收站</button>
        <button type="button" title="在设置中选择桌面组件布局" onClick={() => { void toggleDesktopWidgets(desktopWidgetMode, desktopWidgetLayer); }}><AppIcon name="panel" size={17} />桌面组件</button>
      </footer>
      {onCollapse ? (
        <button
          type="button"
          className="nav-edge-collapse"
          title="折叠侧栏，主区域占满窗口"
          aria-label="折叠侧栏"
          onClick={onCollapse}
        >
          ◂
        </button>
      ) : null}
    </aside>
  );
}
