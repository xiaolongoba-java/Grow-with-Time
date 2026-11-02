import { useEffect, useState } from "react";
import { useAppStore } from "@/store/app";
import { fetchFocusSessions, updateFocusSessionNote } from "@/lib/db";
import type { FocusSession } from "@/types";

type PomodoroPanelProps = {
  compact?: boolean;
  /** Prefer this task for focus; syncs into store when provided. */
  boundTaskId?: string | null;
  onClose?: () => void;
};

/** Compact pomodoro controls for the task detail view. */
export function PomodoroPanel({
  compact = false,
  boundTaskId = null,
  onClose,
}: PomodoroPanelProps) {
  const focusTaskId = useAppStore((s) => s.focusTaskId);
  const tasks = useAppStore((s) => s.tasks);
  const focusSeconds = useAppStore((s) => s.focusSeconds);
  const focusRunning = useAppStore((s) => s.focusRunning);
  const focusMode = useAppStore((s) => s.focusMode);
  const focusPhase = useAppStore((s) => s.focusPhase);
  const focusCycle = useAppStore((s) => s.focusCycle);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const setFocusMode = useAppStore((s) => s.setFocusMode);
  const toggleFocus = useAppStore((s) => s.toggleFocus);
  const resetFocus = useAppStore((s) => s.resetFocus);
  const setFocusTask = useAppStore((s) => s.setFocusTask);

  const activeId = focusRunning ? focusTaskId : boundTaskId ?? focusTaskId;
  const task = tasks.find((t) => t.id === activeId);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [lastSession, setLastSession] = useState<FocusSession | null>(null);

  useEffect(() => {
    if (!focusRunning && boundTaskId && focusTaskId !== boundTaskId) {
      setFocusTask(boundTaskId);
    }
  }, [boundTaskId, focusRunning, focusTaskId, setFocusTask]);

  useEffect(() => {
    if (focusRunning || !activeId) return;
    void fetchFocusSessions(activeId).then((rows) => {
      const last = rows.find((row) => row.ended_at) ?? null;
      setLastSession(last);
      setNote(last?.note ?? "");
    });
  }, [activeId, focusRunning]);

  const mm = String(Math.floor(focusSeconds / 60)).padStart(2, "0");
  const ss = String(focusSeconds % 60).padStart(2, "0");

  return (
    <div className={`pomodoro-panel ${compact ? "is-compact" : ""}`}>
      <div className="pomodoro-head">
        <span className="pomodoro-label">{focusPhase === "break" ? "休息中" : focusMode === "flowtime" ? "Flowtime · 自由专注" : `番茄钟 · 第 ${focusCycle + 1} 轮`}</span>
        <strong className="pomodoro-time">
          {mm}:{ss}
        </strong>
        {onClose ? (
          <button
            type="button"
            className="btn-ghost pomodoro-close"
            title="关闭"
            aria-label="关闭番茄钟"
            onClick={onClose}
          >
            ✕
          </button>
        ) : null}
      </div>
      <p className="pomodoro-task">{task ? task.title : "未选择任务"}</p>
      <div className="focus-mode-picker" role="group" aria-label="专注模式">
        <button type="button" className={focusMode === "pomodoro" ? "is-active" : ""} disabled={focusRunning} onClick={() => setFocusMode("pomodoro")}>{settings.focusWorkMinutes} 分钟</button>
        <button type="button" className={focusMode === "flowtime" ? "is-active" : ""} disabled={focusRunning} onClick={() => setFocusMode("flowtime")}>Flowtime</button>
      </div>
      {focusMode === "pomodoro" ? <details className="focus-preferences"><summary>专注与休息设置</summary><div className="focus-preferences-grid">
        {([
          ["focusWorkMinutes", "专注", 1, 180], ["focusShortBreakMinutes", "短休", 1, 60],
          ["focusLongBreakMinutes", "长休", 1, 120], ["focusCyclesBeforeLongBreak", "长休轮次", 1, 12],
        ] as const).map(([key, label, min, max]) => <label key={key}>{label}<input className="field" type="number" min={min} max={max} value={settings[key]} onChange={(event) => {
          const value = Number(event.target.value);
          if (Number.isInteger(value) && value >= min && value <= max) void updateSettings({ [key]: value });
        }} /></label>)}
        <label className="focus-auto-next"><input type="checkbox" checked={settings.focusAutoStartNext} onChange={(event) => void updateSettings({ focusAutoStartNext: event.target.checked })} />休息结束后自动开始下一段</label>
        <label className="focus-auto-next"><input type="checkbox" checked={settings.focusIdlePause} onChange={(event) => void updateSettings({ focusIdlePause: event.target.checked })} />电脑空闲时自动暂停专注</label>
        <label className="focus-idle-minutes">空闲判定
          <input className="field" type="number" min={1} max={60} value={settings.focusIdleMinutes} disabled={!settings.focusIdlePause} onChange={(event) => {
            const value = Number(event.target.value);
            if (Number.isInteger(value) && value >= 1 && value <= 60) void updateSettings({ focusIdleMinutes: value });
          }} />
          分钟
        </label>
      </div></details> : null}
      {focusRunning && focusPhase === "work" ? <select className="field" aria-label="暂停或结束原因" value={reason} onChange={(event) => setReason(event.target.value)}>
        <option value="">{focusMode === "flowtime" ? "主动结束" : "手动暂停"}</option>
        <option value="被打断">被打断</option><option value="需要休息">需要休息</option><option value="切换任务">切换任务</option>
      </select> : null}
      {focusPhase === "work" && (focusRunning || lastSession) ? <textarea className="field focus-session-note" aria-label="本次专注笔记" placeholder="这段时间做了什么？（可选）" value={note} onChange={(event) => setNote(event.target.value)} /> : null}
      <div className="pomodoro-actions">
        <button
          type="button"
          className="btn-primary"
          style={{ width: "auto", padding: "6px 14px" }}
          onClick={() => {
            if (!focusRunning) setNote("");
            void toggleFocus(focusRunning && focusPhase === "work" ? (reason || (focusMode === "flowtime" ? "主动结束" : "手动暂停")) : undefined, focusRunning && focusPhase === "work" ? note : undefined)
              .then(() => setReason(""));
          }}
          disabled={!task}
        >
          {focusPhase === "break" ? "结束休息" : focusRunning ? (focusMode === "flowtime" ? "结束" : "暂停") : "开始"}
        </button>
        <button type="button" className="btn-ghost" onClick={() => void resetFocus()}>
          重置
        </button>
        {!focusRunning && lastSession ? <button type="button" className="btn-ghost" onClick={() => void updateFocusSessionNote(lastSession.id, note).then(() => useAppStore.getState().setToast("专注笔记已保存"))}>保存笔记</button> : null}
      </div>
    </div>
  );
}
