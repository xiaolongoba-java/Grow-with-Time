import { useEffect, useMemo, useState } from "react";
import { PageCloseButton } from "@/components/PageCloseButton";
import { useAppStore } from "@/store/app";
import { fetchDailyReflections, fetchDaySnapshots, fetchGoalEntries, fetchGoals, getSetting, setSetting } from "@/lib/db";
import type { DailyReflection, DaySnapshot, Goal, GoalEntry } from "@/types";
import { localWeekStartKey } from "@/lib/growth";
import { addDays, todayDateString } from "@/lib/dates";
import { weeklyReviewStats } from "@/lib/weeklyReview";
import { isActiveTask } from "@/lib/tasks";

export function ReviewView() {
  const tasks = useAppStore((s) => s.tasks);
  const [topThree, setTopThree] = useState<string[]>([]);
  const [taskQuery, setTaskQuery] = useState("");
  const nextWeek = addDays(localWeekStartKey(), 7);
  const [snapshots, setSnapshots] = useState<DaySnapshot[]>([]);
  const [reflections, setReflections] = useState<DailyReflection[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [goalEntries, setGoalEntries] = useState<GoalEntry[]>([]);

  useEffect(() => {
    void Promise.all([fetchDaySnapshots(), fetchDailyReflections(), fetchGoals(), fetchGoalEntries()]).then(
      ([nextSnapshots, nextReflections, nextGoals, nextEntries]) => {
        setSnapshots(nextSnapshots);
        setReflections(nextReflections);
        setGoals(nextGoals);
        setGoalEntries(nextEntries);
      },
    );
  }, []);

  useEffect(() => {
    void getSetting(`weekly_top_three:${nextWeek}`).then((raw) => {
      try { const parsed: unknown = JSON.parse(raw ?? "[]"); setTopThree(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string").slice(0, 3) : []); }
      catch { setTopThree([]); }
    });
  }, [nextWeek]);

  const stats = useMemo(() => weeklyReviewStats(tasks, todayDateString()), [tasks]);

  const topCandidates = useMemo(() => tasks.filter((task) =>
    !task.parent_id && !task.deleted_at && (isActiveTask(task) || topThree.includes(task.id)) &&
    task.title.toLocaleLowerCase().includes(taskQuery.trim().toLocaleLowerCase())
  ).sort((a, b) => Number(topThree.includes(b.id)) - Number(topThree.includes(a.id)) || a.priority - b.priority || b.updated_at.localeCompare(a.updated_at))
    .slice(0, 15), [tasks, taskQuery, topThree]);

  const toggleTopThree = (id: string) => {
    const next = topThree.includes(id) ? topThree.filter((value) => value !== id) : [...topThree, id].slice(0, 3);
    if (!topThree.includes(id) && topThree.length >= 3) return;
    setTopThree(next);
    void setSetting(`weekly_top_three:${nextWeek}`, JSON.stringify(next));
  };

  const reflectionEntries = useMemo(() => {
    const snapshotMap = new Map(snapshots.map((item) => [item.plan_date, item]));
    const entries = reflections
      .map((item) => ({
        date: item.reflection_date,
        text: item.harvest.trim() || item.highlight.trim() || item.tomorrow_note.trim(),
        summary: item.auto_summary,
        snapshot: snapshotMap.get(item.reflection_date),
        legacy: false,
      }))
      .filter((item) => item.text);
    const existingDates = new Set(entries.map((item) => item.date));
    for (const snapshot of snapshots) {
      if (snapshot.reflection.trim() && !existingDates.has(snapshot.plan_date)) {
        entries.push({
          date: snapshot.plan_date,
          text: snapshot.reflection.trim(),
          summary: "历史晚间收尾记录",
          snapshot,
          legacy: true,
        });
      }
    }
    return entries.sort((a, b) => b.date.localeCompare(a.date));
  }, [reflections, snapshots]);

  const weekCreated = stats.created.reduce((sum, value) => sum + value, 0);
  const weekCompleted = stats.completedCount;
  const activeGoals = goals.filter((goal) => goal.status === "active");
  const weekday = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString("zh-CN", { weekday: "short" });

  return (
    <main className="main-workspace review-workspace">
      <header className="review-hero">
        <div>
          <span className="review-kicker">WEEKLY REVIEW · 本周 {stats.start.slice(5)}—{todayDateString().slice(5)}</span>
          <h2>这一周，时间留下了什么</h2>
          <p>不只看完成了多少，也看看精力落在哪里、哪些片段值得留下。</p>
        </div>
        <div className="review-hero-total"><strong>{weekCompleted}</strong><span>件事情完成</span></div>
        <PageCloseButton />
      </header>

      <section className="review-metrics" aria-label="本周摘要">
        <article><span>本周完成率</span><strong>{stats.rate}%</strong><small>本周新建、计划或截止的任务</small></article>
        <article><span>本周延期完成</span><strong>{stats.delayRate}%</strong><small>按本周完成任务的截止日期计算</small></article>
        <article><span>本周常完成时段</span><strong>{stats.peakHour === null ? "—" : `${stats.peakHour}:00`}</strong><small>按本周完成时间计算</small></article>
      </section>

      <div className="review-main-grid">
        <section className="review-story-card review-rhythm">
          <div className="review-section-head"><div><span>本周节奏</span><h3>新计划与完成情况</h3></div><div className="review-chart-legend"><i className="is-created" />新增 {weekCreated}<i className="is-completed" />完成 {weekCompleted}</div></div>
          <div className="review-rhythm-chart">
            {stats.days.map((day, i) => <div className={`review-day ${day > todayDateString() ? "is-future" : ""}`} key={day} title={`${day} · 新增 ${stats.created[i]} · 完成 ${stats.completed[i]}`}>
              <div className="review-bar-pair"><i className="is-created" style={{ height: day > todayDateString() ? "0%" : `${Math.max(5, (stats.created[i] / stats.max) * 100)}%` }} /><i className="is-completed" style={{ height: day > todayDateString() ? "0%" : `${Math.max(5, (stats.completed[i] / stats.max) * 100)}%` }} /></div>
              <strong>{weekday(day)}</strong><span>{day.slice(5).replace("-", "/")}</span>
            </div>)}
          </div>
        </section>

        <section className="review-story-card review-goals">
          <div className="review-section-head"><div><span>长期方向</span><h3>本周目标投入</h3></div><b>{activeGoals.length}</b></div>
        <div className="review-goal-list">
          {activeGoals.map((goal) => {
            const startKey = localWeekStartKey();
            const value = goalEntries
              .filter((entry) => entry.goal_id === goal.id && entry.entry_date >= startKey && entry.entry_date <= todayDateString())
              .reduce((sum, entry) => sum + Number(entry.value), 0);
            return (
              <div key={goal.id} className="review-goal-row">
                <i style={{ background: goal.color }} />
                <span>{goal.title}</span>
                <strong>{Math.round(value * 10) / 10}{goal.unit}</strong>
              </div>
            );
          })}
          {!activeGoals.length ? <p className="review-soft-empty">暂无进行中的长期目标。</p> : null}
        </div>
        </section>
      </div>

      <section className="review-story-card review-next-week">
        <div className="review-section-head"><div><span>下周方向 · {nextWeek}</span><h3>选出最重要的三件事</h3></div><b>{topThree.length}/3</b></div>
        <p className="review-soft-empty">从未完成的任务中选择，选择会保存在下周重点清单里。</p>
        <input className="field" aria-label="搜索下周重点任务" placeholder="搜索任务" value={taskQuery} onChange={(event) => setTaskQuery(event.target.value)} />
        <div className="review-top-list">{topCandidates.map((task) => <button type="button" key={task.id} className={topThree.includes(task.id) ? "is-selected" : ""} onClick={() => toggleTopThree(task.id)}>
          <span>{topThree.includes(task.id) ? `${topThree.indexOf(task.id) + 1}.` : "+"}</span>{task.title}
        </button>)}</div>
        {!topCandidates.length ? <p className="review-soft-empty">没有匹配的待办任务。</p> : null}
      </section>

      <section className="review-story-card review-reflections">
        <div className="review-reflections-head">
          <div>
            <span className="review-section-label">生活切片</span>
            <h3>拾光回望</h3>
            <p>从最近的手账里，重新看见那些值得记住的日子。</p>
          </div>
          <span>{reflectionEntries.length} 条记录</span>
        </div>
        {reflectionEntries.length ? (
          <div className="review-reflection-list">
            {reflectionEntries
              .slice(0, 7)
              .map((item) => (
                <article key={`${item.date}-${item.legacy ? "legacy" : "moment"}`}>
                  <div className="review-reflection-date"><time>{item.date.slice(5).replace("-", ".")}</time><span>{weekday(item.date)}</span></div>
                  <div><p>{item.text}</p><span>
                    {item.snapshot
                      ? `完成 ${item.snapshot.completed_minutes} / 计划 ${item.snapshot.planned_minutes} 分钟`
                      : item.summary || "今日拾光"}
                    {item.legacy ? " · 旧版记录" : ""}
                  </span></div>
                </article>
              ))}
          </div>
        ) : (
          <p className="review-reflection-empty">
            完成“今日收尾”或保存一条“今日拾光”后，回望会出现在这里。
          </p>
        )}
      </section>
    </main>
  );
}
