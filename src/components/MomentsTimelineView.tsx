import { useEffect, useMemo, useState } from "react";
import { PageCloseButton } from "@/components/PageCloseButton";
import { fetchDailyReflections, fetchFocusSessions, fetchInspirations } from "@/lib/db";
import { localDateKey } from "@/lib/growth";
import { stripInspirationMarkup } from "@/lib/moments";
import { useAppStore } from "@/store/app";
import type { DailyReflection, FocusSession, Inspiration } from "@/types";

type Entry = { id: string; date: string; stamp: string; kind: "idea" | "reflection" | "task" | "focus"; title: string; detail: string; url?: string | null; taskId?: string };
const LABELS: Record<Entry["kind"], string> = { idea: "念头", reflection: "拾光", task: "完成", focus: "专注" };

export function MomentsTimelineView() {
  const tasks = useAppStore((state) => state.tasks);
  const selectTask = useAppStore((state) => state.selectTask);
  const setNav = useAppStore((state) => state.setNav);
  const privacyMode = useAppStore((state) => state.settings.privacyMode);
  const focusRunning = useAppStore((state) => state.focusRunning);
  const [ideas, setIdeas] = useState<Inspiration[]>([]);
  const [reflections, setReflections] = useState<DailyReflection[]>([]);
  const [sessions, setSessions] = useState<FocusSession[]>([]);
  const [filter, setFilter] = useState<"all" | Entry["kind"]>("all");
  useEffect(() => {
    void Promise.all([fetchInspirations(true), fetchDailyReflections(), fetchFocusSessions()]).then(([a, b, c]) => {
      setIdeas(a); setReflections(b); setSessions(c);
    });
  }, [focusRunning]);
  const entries = useMemo(() => {
    const list: Entry[] = [
      ...ideas.map((idea) => ({ id: idea.id, date: localDateKey(new Date(idea.created_at)), stamp: idea.created_at, kind: "idea" as const, title: stripInspirationMarkup(idea.content) || idea.content, detail: idea.status === "processed" ? "已转任务" : "拾念箱", url: idea.source_url })),
      ...reflections.map((reflection) => ({ id: reflection.id, date: reflection.reflection_date, stamp: `${reflection.reflection_date}T23:59:00`, kind: "reflection" as const, title: reflection.highlight || reflection.harvest || "今日拾光", detail: reflection.mood || "日记" })),
      ...tasks.filter((task) => !task.parent_id && !task.deleted_at && task.completed_at).map((task) => ({ id: task.id, date: localDateKey(new Date(task.completed_at!)), stamp: task.completed_at!, kind: "task" as const, title: task.title, detail: "任务完成", taskId: task.id })),
      ...sessions.filter((session) => session.ended_at && session.duration_sec > 0).map((session) => ({ id: session.id, date: localDateKey(new Date(session.started_at)), stamp: session.started_at, kind: "focus" as const, title: tasks.find((task) => task.id === session.task_id)?.title || "自由专注", detail: `${Math.round(session.duration_sec / 60)} 分钟 · ${session.mode === "flowtime" ? "Flowtime" : "番茄钟"}${session.interruption_reason ? ` · ${session.interruption_reason}` : ""}${session.note ? ` · ${session.note}` : ""}`, taskId: session.task_id ?? undefined })),
    ];
    return list.filter((entry) => filter === "all" || entry.kind === filter).sort((a, b) => b.stamp.localeCompare(a.stamp));
  }, [ideas, reflections, sessions, tasks, filter]);
  const groups = useMemo(() => {
    const map = new Map<string, Entry[]>();
    for (const entry of entries) map.set(entry.date, [...(map.get(entry.date) ?? []), entry]);
    return [...map];
  }, [entries]);
  const openEntry = (entry: Entry) => {
    if (entry.taskId) { selectTask(entry.taskId); return; }
    if (entry.kind === "idea") setNav("inspirations");
    if (entry.kind === "reflection") setNav("daily-reflection");
  };
  return <main className="main-workspace moments-page moments-timeline-page">
    <header className="moment-page-heading"><div className="moment-heading-copy"><span>拾光 · 时间线</span><h2>留下的片段</h2><p>念头、日记、完成的事和专注，按时间放在一起。</p></div><PageCloseButton /></header>
    <nav className="moments-timeline-filters" aria-label="筛选时间线">{(["all", "idea", "reflection", "task", "focus"] as const).map((kind) => <button type="button" key={kind} className={filter === kind ? "is-active" : ""} onClick={() => setFilter(kind)}>{kind === "all" ? "全部" : LABELS[kind]}</button>)}</nav>
    {groups.length ? <div className="moments-timeline-groups">{groups.map(([date, items]) => <section key={date}><h3>{date}</h3><ol>{items.map((entry) => <li key={`${entry.kind}:${entry.id}`} className={`is-${entry.kind}`}><span className="moment-timeline-kind">{LABELS[entry.kind]}</span><div><button type="button" onClick={() => openEntry(entry)}>{privacyMode ? `${LABELS[entry.kind]}内容已隐藏` : entry.title}</button><small>{privacyMode ? "无痕模式已开启" : entry.detail}</small>{!privacyMode && entry.url ? <a href={entry.url} target="_blank" rel="noreferrer">查看来源 ↗</a> : null}</div></li>)}</ol></section>)}</div> : <p className="review-soft-empty">这里还没有记录。记下一念或完成一件事后，会从这里开始生长。</p>}
  </main>;
}
