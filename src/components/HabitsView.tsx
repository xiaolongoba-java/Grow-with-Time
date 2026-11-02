import { useEffect, useMemo, useState } from "react";
import { PageCloseButton } from "@/components/PageCloseButton";
import { useAppStore } from "@/store/app";
import { addDays, todayDateString, startOfWeek } from "@/lib/dates";
import { fetchGoals, updateHabitGoal, updateHabitTarget, updateHabitReminder } from "@/lib/db";
import type { Goal } from "@/types";
import { habitWeeks, habitWeekStreak } from "@/lib/habits";

export function HabitsView() {
  const habits = useAppStore((s) => s.habits);
  const habitChecks = useAppStore((s) => s.habitChecks);
  const habitExceptions = useAppStore((s) => s.habitExceptions);
  const addHabit = useAppStore((s) => s.addHabit);
  const removeHabit = useAppStore((s) => s.removeHabit);
  const toggleHabitDay = useAppStore((s) => s.toggleHabitDay);
  const toggleHabitExcuse = useAppStore((s) => s.toggleHabitExcuse);
  const [title, setTitle] = useState("");
  const [newTarget, setNewTarget] = useState(3);
  const [goals, setGoals] = useState<Goal[]>([]);
  const today = todayDateString();
  const [weekStart, setWeekStart] = useState(() => startOfWeek(today));

  useEffect(() => {
    void fetchGoals().then(setGoals);
  }, []);

  const weekDates = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  }, [weekStart]);

  const create = () => {
    if (!title.trim()) return;
    void addHabit(title.trim(), newTarget);
    setTitle("");
  };

  return (
    <main className="main-workspace" style={{ padding: 22, overflow: "auto" }}>
      <div className="workspace-top" style={{ padding: 0, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h2 style={{ fontFamily: "var(--font-display)", margin: 0 }}>习惯追踪</h2>
        <PageCloseButton />
      </div>
      <div className="habit-create-row">
        <input
          className="field"
          placeholder="例如：每周运动 3 次"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") create();
          }}
        />
        <label className="habit-target-input">每周 <select className="field" aria-label="每周目标次数" value={newTarget} onChange={(e) => setNewTarget(Number(e.target.value))}>
          {[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{n}</option>)}
        </select> 次</label>
        <button
          type="button"
          className="btn-primary"
          style={{ width: "auto" }}
          onClick={create}
        >
          添加
        </button>
      </div>

      {!habits.length ? (
        <div className="empty-state">创建第一个习惯开始追踪。</div>
      ) : (
        habits.map((habit) => {
          const checks = habitChecks.filter((c) => c.habit_id === habit.id);
          const exceptions = habitExceptions.filter((entry) => entry.habit_id === habit.id);
          const weeks = habitWeeks(checks, habit.target_per_week, today, 5, exceptions);
          const weekCount = weeks.at(-1)?.count ?? 0;
          const streak = habitWeekStreak(weeks);

          return (
            <section key={habit.id} className="habits-card" style={{ marginBottom: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <strong className={streak > 0 ? "streak-pop" : ""}>
                  {habit.title}
                </strong>
                <button
                  type="button"
                  className="btn-ghost danger"
                  onClick={() => void removeHabit(habit.id)}
                >
                  删除
                </button>
              </div>
              <p style={{ color: "var(--text-muted)", fontSize: 13 }}>
                本周 {weekCount}/{weeks.at(-1)?.required ?? habit.target_per_week} 次 · 连续达标 {streak} 周
              </p>
              <div className="habit-week-history" aria-label="最近五周达标情况">
                {weeks.map((week, index) => <span key={week.start} className={week.met ? "is-met" : ""} title={`${week.start}—${week.end}：${week.count}/${habit.target_per_week}`}>
                  {index === weeks.length - 1 ? "本周" : week.start.slice(5).replace("-", "/")} <b>{week.count}/{week.required}</b>
                </span>)}
              </div>
              <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
                <label className="habit-target-input">每周目标 <select className="field" aria-label={`${habit.title}每周目标`} value={habit.target_per_week} onChange={(event) =>
                  void updateHabitTarget(habit.id, Number(event.target.value)).then(() => useAppStore.getState().refreshAll())
                }>{[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{n} 次</option>)}</select></label>
                <select
                  className="field"
                  value={habit.goal_id ?? ""}
                  onChange={(event) =>
                    void updateHabitGoal(
                      habit.id,
                      event.target.value || null,
                      habit.goal_contribution,
                    ).then(() => useAppStore.getState().refreshAll())
                  }
                >
                  <option value="">不关联成长目标</option>
                  {goals.filter((goal) =>
                    goal.status === "active" &&
                    ["quantity", "frequency"].includes(goal.goal_type)
                  ).map((goal) => (
                    <option key={goal.id} value={goal.id}>{goal.title}</option>
                  ))}
                </select>
                <input
                  className="field"
                  type="number"
                  min={0.1}
                  step={0.1}
                  title="每次打卡贡献值"
                  style={{ width: 88 }}
                  value={habit.goal_contribution}
                  onChange={(event) =>
                    void updateHabitGoal(
                      habit.id,
                      habit.goal_id,
                      Math.max(0.1, Number(event.target.value) || 1),
                    ).then(() => useAppStore.getState().refreshAll())
                  }
                />
              </div>
              <label className="habit-reminder-field">每日提醒 <input className="field" type="time" aria-label={`${habit.title}提醒时间`} value={habit.reminder_time ?? ""} onChange={(event) => void updateHabitReminder(habit.id, event.target.value || null).then(() => useAppStore.getState().refreshAll())} /><button type="button" className="btn-ghost" onClick={() => void updateHabitReminder(habit.id, null).then(() => useAppStore.getState().refreshAll())}>关闭提醒</button></label>
              <div className="habit-week-nav"><button type="button" className="btn-ghost" onClick={() => setWeekStart(addDays(weekStart, -7))}>‹ 上周</button><span>{weekStart} — {addDays(weekStart, 6)}</span><button type="button" className="btn-ghost" disabled={weekStart >= startOfWeek(today)} onClick={() => setWeekStart(addDays(weekStart, 7))}>下周 ›</button></div>
              <div className="habit-day-grid">
                {weekDates.map((date) => {
                  const on = checks.some((c) => c.check_date === date);
                  const excused = exceptions.some((entry) => entry.exception_date === date);
                  return (
                    <div className="habit-day-cell" key={date}><span>{date.slice(5)}</span>
                      <button type="button" disabled={date > today} className={`tag-pill ${on ? "on" : ""}`} onClick={() => void toggleHabitDay(habit.id, date)}>{on ? "已打卡" : "打卡"}</button>
                      <button type="button" disabled={date > today || on} className={`tag-pill ${excused ? "on" : ""}`} onClick={() => void toggleHabitExcuse(habit.id, date)}>{excused ? "已请假" : "请假"}</button>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })
      )}
    </main>
  );
}
