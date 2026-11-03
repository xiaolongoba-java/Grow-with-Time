import { useEffect, useMemo, useRef, useState } from "react";
import { register, isRegistered, unregister } from "@tauri-apps/plugin-global-shortcut";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { DesktopNotificationCards } from "@/components/DesktopNotificationCards";
import { NavSidebar } from "@/components/NavSidebar";
import { MainWorkspace } from "@/components/MainWorkspace";
import { getWorkspaceModule } from "@/lib/moduleNavigation";
import { TodayTimeline } from "@/components/TodayTimeline";
import { DetailDrawer } from "@/components/DetailDrawer";
import { KnowledgeLibrary } from "@/components/KnowledgeLibrary";
import { CommandPalette } from "@/components/CommandPalette";
import { OnboardingGuide } from "@/components/OnboardingGuide";
import { FocusRecoveryDialog } from "@/components/FocusRecoveryDialog";
import { MorningPlanDialog } from "@/components/MorningPlanDialog";
import { CreateTaskDialog } from "@/components/CreateTaskDialog";
import { GlassTitlebar } from "@/components/GlassTitlebar";
import { VersionUpdateNotice } from "@/components/VersionUpdateNotice";
import { formatIdleDuration, idlePauseAt, readIdleSeconds, shouldPauseForIdle } from "@/lib/idle";
import { nextRunningTimerDueAt } from "@/lib/timers";
import {
  createNotificationRecord,
  ensureReminderRecord,
  ensureMissedNotification,
  fetchDueFutureLetters,
  fetchDueNotifications,
  getSetting,
  setSetting,
  setNotificationStatus,
  markFutureLetterDelivered,
} from "@/lib/db";
import { privacySafeNotification } from "@/lib/privacy";
import { useAppStore } from "@/store/app";
import { filterTasksByView } from "@/lib/tasks";
import { startOfWeek, todayDateString } from "@/lib/dates";
import { habitReminderDue } from "@/lib/habits";
import { openDesktopWidgets } from "@/lib/desktopWidgets";
import {
  HOTKEY_ACTIONS,
  HOTKEYS_CHANGED_EVENT,
  hotkeyRegistrationErrorKey,
  isHotkeyEnabled,
  matchesAccelerator,
  resolveAccelerator,
  type HotkeyActionId,
  type HotkeyDraft,
} from "@/lib/hotkeys";
import { requestLedgerEntryOpen } from "@/lib/ledgerQuickAdd";
import {
  applyPrivacyToReminderPlans,
  buildMissedReminderPlans,
  buildNativeReminderPlans,
  missedReminderNeedsPopup,
  OS_REMINDER_LIMIT,
  selectOsReminderWindow,
  type ReminderSyncStatus,
} from "@/lib/nativeReminders";

const NAV_COLLAPSE_KEY = "minimal.navCollapsed";
const REMINDER_RESYNC_MS = 6 * 60 * 60 * 1000;

type OsReminderSyncResult = {
  ok: boolean;
  scheduledCount: number;
  overflowCount: number;
  truncated: boolean;
  error: string | null;
  hostedIds?: string[];
};

type OsHostState = {
  osOk: boolean;
  hostedIds: Set<string>;
};

const EMPTY_OS_HOST: OsHostState = { osOk: false, hostedIds: new Set() };

export function MainApp() {
  const bootstrap = useAppStore((s) => s.bootstrap);
  const maybeRollover = useAppStore((s) => s.maybeRollover);
  const ready = useAppStore((s) => s.ready);
  const error = useAppStore((s) => s.error);
  const selectedTaskId = useAppStore((s) => s.selectedTaskId);
  const createTaskOpen = useAppStore((s) => s.createTaskOpen);
  const selectTask = useAppStore((s) => s.selectTask);
  const deleteTask = useAppStore((s) => s.deleteTask);
  const toast = useAppStore((s) => s.toast);
  const setToast = useAppStore((s) => s.setToast);
  const canUndo = useAppStore((s) => s.canUndo);
  const undo = useAppStore((s) => s.undo);
  const setNav = useAppStore((s) => s.setNav);
  const tasks = useAppStore((s) => s.tasks);
  const nav = useAppStore((s) => s.nav);
  const tagMap = useAppStore((s) => s.tagMap);
  const activeTagId = useAppStore((s) => s.activeTagId);
  const filter = useAppStore((s) => s.filter);
  const settings = useAppStore((s) => s.settings);
  const timers = useAppStore((s) => s.timers);
  const settleTimers = useAppStore((s) => s.settleTimers);
  const refreshTimers = useAppStore((s) => s.refreshTimers);
  const focusRunning = useAppStore((s) => s.focusRunning);
  const tickFocus = useAppStore((s) => s.tickFocus);

  useEffect(() => {
    if (!ready) return;
    let busy = false;
    const deliverHabitReminders = async () => {
      if (busy || !await isPermissionGranted()) return;
      busy = true;
      try {
        const state = useAppStore.getState();
        const now = new Date();
        const today = todayDateString();
        for (const habit of state.habits) {
          const thisWeek = startOfWeek(today);
          if (state.habitChecks.filter((item) => item.habit_id === habit.id && item.check_date >= thisWeek && item.check_date <= today).length >= habit.target_per_week) continue;
          const checked = state.habitChecks.some((item) => item.habit_id === habit.id && item.check_date === today);
          const excused = state.habitExceptions.some((item) => item.habit_id === habit.id && item.exception_date === today);
          if (!habitReminderDue(habit.reminder_time, today, now, checked, excused)) continue;
          const key = `habit_reminder_last:${habit.id}`;
          if (await getSetting(key) === today) continue;
          sendNotification(state.settings.privacyMode
            ? { title: "日进 · 习惯提醒", body: "今天还有一个习惯等待打卡" }
            : { title: `习惯提醒 · ${habit.title}`, body: "打开习惯追踪，完成今天的打卡" });
          await setSetting(key, today);
        }
      } finally { busy = false; }
    };
    void deliverHabitReminders().catch(() => undefined);
    const timer = window.setInterval(() => void deliverHabitReminders().catch(() => undefined), 60_000);
    return () => window.clearInterval(timer);
  }, [ready]);
  const [appHotkeys, setAppHotkeys] = useState<Record<HotkeyActionId, HotkeyDraft>>(() =>
    Object.fromEntries(
      HOTKEY_ACTIONS.map((action) => [
        action.id,
        { enabled: true, accelerator: action.defaultAccelerator },
      ]),
    ) as Record<HotkeyActionId, HotkeyDraft>,
  );

  const overdueSignature = useMemo(
    () =>
      tasks
        .filter((task) => task.status === "pending" && task.due_date && !task.parent_id)
        .map((task) => `${task.id}:${task.due_date}:${task.due_time ?? ""}`)
        .join("|"),
    [tasks],
  );

  const [navCollapsed, setNavCollapsed] = useState(() => {
    try {
      return localStorage.getItem(NAV_COLLAPSE_KEY) === "1";
    } catch {
      return false;
    }
  });

  const setReminderSync = useAppStore((s) => s.setReminderSync);
  const lastOsHostRef = useRef<OsHostState>(EMPTY_OS_HOST);
  const reminderPassRef = useRef(Promise.resolve());
  const runFullReminderPassRef = useRef<() => Promise<void>>(async () => undefined);

  const enqueueReminderPass = (fn: () => Promise<void>) => {
    const run = reminderPassRef.current.then(fn, fn);
    reminderPassRef.current = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const syncOsReminders = async (): Promise<OsHostState> => {
    const status: ReminderSyncStatus = {
      osAvailable: false,
      permissionGranted: false,
      scheduledCount: 0,
      overflowCount: 0,
      truncated: false,
      totalUpcoming: 0,
      lastOkAt: useAppStore.getState().reminderSync.lastOkAt,
      lastError: null,
    };
    try {
      const granted = await isPermissionGranted();
      status.permissionGranted = granted;
      const snapshot = useAppStore.getState();
      const scheduled = applyPrivacyToReminderPlans(
        buildNativeReminderPlans(snapshot.tasks, snapshot.settings.notifyAhead),
        snapshot.settings.privacyMode,
      );
      status.totalUpcoming = scheduled.length;
      if (!granted) {
        await invoke("sync_native_notifications", { reminders: [] });
        status.lastError = "未授予通知权限";
        lastOsHostRef.current = EMPTY_OS_HOST;
        setReminderSync(status);
        return EMPTY_OS_HOST;
      }
      const result = await invoke<OsReminderSyncResult>("sync_native_notifications", {
        reminders: scheduled,
      });
      const hostedIds = result.ok
        ? new Set(
            Array.isArray(result.hostedIds)
              ? result.hostedIds
              : selectOsReminderWindow(scheduled).windowed.map((item) => item.reminderId),
          )
        : new Set<string>();
      const host: OsHostState = { osOk: result.ok, hostedIds };
      lastOsHostRef.current = host;
      status.osAvailable = result.ok;
      status.scheduledCount = result.scheduledCount;
      status.overflowCount = result.overflowCount;
      status.truncated = result.truncated;
      if (result.ok) {
        status.lastOkAt = Date.now();
        status.lastError = result.truncated
          ? `系统队列上限 ${OS_REMINDER_LIMIT} 条 / 90 天，其余在应用运行时补发`
          : null;
      } else {
        status.lastError = result.error || "系统提醒登记失败，已改用应用内调度";
      }
      setReminderSync(status);
      return host;
    } catch (error) {
      lastOsHostRef.current = EMPTY_OS_HOST;
      status.lastError = error instanceof Error ? error.message : "系统提醒同步失败";
      setReminderSync(status);
      return EMPTY_OS_HOST;
    }
  };

  const scanMissedReminders = async (host: OsHostState) => {
    const snapshot = useAppStore.getState();
    const now = Date.now();
    const stored = await getSetting("native_reminder_last_scan_at");
    const lastScan = stored ? Number(stored) : now;
    const missed = buildMissedReminderPlans(
      snapshot.tasks,
      snapshot.settings.notifyAhead,
      lastScan,
      now,
    );
    for (const item of missed) {
      const created = await ensureReminderRecord({
        taskId: item.taskId,
        title: item.title,
        body: item.body,
        scheduledAt: new Date(item.fireAtMs).toISOString(),
      });
      if (created && missedReminderNeedsPopup(item, host.osOk, host.hostedIds)) {
        const copy = privacySafeNotification(
          snapshot.settings.privacyMode,
          item.title,
          item.body,
        );
        sendNotification(copy);
      }
    }
    await setSetting("native_reminder_last_scan_at", String(now));
    if (missed.length) {
      window.dispatchEvent(new Event("notifications:changed"));
    }
  };

  const runFullReminderPass = () =>
    enqueueReminderPass(async () => {
      const host = await syncOsReminders();
      await scanMissedReminders(host);
    });
  const runMissedOnlyPass = () =>
    enqueueReminderPass(async () => {
      await scanMissedReminders(lastOsHostRef.current);
    });
  runFullReminderPassRef.current = runFullReminderPass;

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    if (!ready) return;

    let cancelled = false;
    let secondFrame: number | null = null;
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        if (cancelled) return;
        const appWindow = getCurrentWindow();
        void appWindow
          .show()
          .then(() => appWindow.setFocus())
          .catch(() => undefined);
      });
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame !== null) window.cancelAnimationFrame(secondFrame);
    };
  }, [ready]);

  // Single global focus ticker — uses absolute endsAt so sleep gaps are settled.
  useEffect(() => {
    if (!focusRunning) return;
    const id = window.setInterval(() => tickFocus(), 1000);
    const onVisible = () => {
      if (document.visibilityState === "visible") tickFocus();
      else useAppStore.getState().persistFocusHeartbeat(true);
    };
    const onPageHide = () => {
      useAppStore.getState().persistFocusHeartbeat(true);
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [focusRunning, tickFocus]);

  // Pause a running session when the machine has been idle for a while, so
  // focus totals do not include time spent away from the desk.
  useEffect(() => {
    if (!focusRunning || !settings.focusIdlePause) return;
    let stopped = false;
    const check = async () => {
      const state = useAppStore.getState();
      if (stopped || !state.focusRunning || state.focusPhase !== "work") return;
      const idle = await readIdleSeconds();
      if (stopped || idle === null) return;
      if (!shouldPauseForIdle(idle, state.settings.focusIdleMinutes)) return;
      const label = formatIdleDuration(idle);
      const pausedAt = idlePauseAt(Date.now(), idle, state.focusStartedAt ?? Date.now(),
        state.focusMode === "pomodoro" ? state.focusEndsAt : null);
      await state.toggleFocus(`离开电脑 ${label}`, undefined, pausedAt);
      if (!stopped) state.setToast(`检测到你离开 ${label}，专注已自动暂停`);
    };
    const timer = window.setInterval(() => void check().catch(() => undefined), 30_000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [focusRunning, settings.focusIdlePause, settings.focusIdleMinutes]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void maybeRollover();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [maybeRollover]);

  useEffect(() => {
    try {
      localStorage.setItem(NAV_COLLAPSE_KEY, navCollapsed ? "1" : "0");
    } catch {
      /* ignore */
    }
    document.documentElement.dataset.nav =
      navCollapsed ? "collapsed" : "expanded";
  }, [navCollapsed]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), canUndo ? 6000 : 2200);
    return () => window.clearTimeout(t);
  }, [toast, canUndo, setToast]);

  useEffect(() => {
    const registered = new Map<string, string>();
    const startOrFocusCountdown = () => {
      const store = useAppStore.getState();
      store.setNav("reminders");
      void invoke("open_main_window", { nav: "reminders" }).catch(() => undefined);
      const running = store.timers.find((timer) => timer.running && timer.kind === "task");
      if (!running) {
        void store.addTimer({
          kind: "task",
          title: "快捷倒计时",
          interval_sec: 25 * 60,
          start: true,
        });
      }
    };
    const handlers: Record<string, () => void> = {
      quick_add: () => {
        void invoke("show_quick_add");
      },
      inspiration: () => {
        void invoke("show_inspiration");
      },
      ledger_quick_add: () => {
        setNav("ledger");
        requestLedgerEntryOpen();
        void invoke("open_main_window", { nav: "ledger" }).catch(() => undefined);
      },
      countdown: startOrFocusCountdown,
    };
    const sync = async () => {
      for (const action of HOTKEY_ACTIONS.filter((item) => item.scope === "global")) {
        const enabled = isHotkeyEnabled(await getSetting(action.enabledKey));
        const next = resolveAccelerator(action, await getSetting(action.acceleratorKey));
        const previous = registered.get(action.id);
        if (!enabled) {
          if (previous && (await isRegistered(previous))) await unregister(previous);
          registered.delete(action.id);
          continue;
        }
        try {
          if (previous === next && (await isRegistered(next))) continue;
          if (await isRegistered(next)) await unregister(next);
          await register(next, handlers[action.id]);
          if (previous && previous !== next && (await isRegistered(previous))) {
            await unregister(previous);
          }
          registered.set(action.id, next);
          await setSetting(hotkeyRegistrationErrorKey(action.id), "");
        } catch (error) {
          await setSetting(
            hotkeyRegistrationErrorKey(action.id),
            error instanceof Error ? error.message : String(error),
          );
        }
      }
    };
    const onChanged = () => {
      void sync();
    };
    void sync().catch(() => undefined);
    window.addEventListener(HOTKEYS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(HOTKEYS_CHANGED_EVENT, onChanged);
  }, [setNav]);

  useEffect(() => {
    const loadAppHotkeys = async () => {
      const entries = await Promise.all(
        HOTKEY_ACTIONS.filter((item) => item.scope === "app").map(async (action) => {
          const [enabled, accelerator] = await Promise.all([
            getSetting(action.enabledKey),
            getSetting(action.acceleratorKey),
          ]);
          return [
            action.id,
            {
              enabled: isHotkeyEnabled(enabled),
              accelerator: resolveAccelerator(action, accelerator),
            },
          ] as const;
        }),
      );
      setAppHotkeys((current) => ({
        ...current,
        ...Object.fromEntries(entries),
      }));
    };
    void loadAppHotkeys();
    const onChanged = () => {
      void loadAppHotkeys();
    };
    window.addEventListener(HOTKEYS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(HOTKEYS_CHANGED_EVENT, onChanged);
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen("tray:today", () => setNav("today")).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, [setNav]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen<string>("notification:open-task", (event) => {
      selectTask(event.payload);
    }).then((fn) => { unlisten = fn; });
    return () => unlisten?.();
  }, [selectTask]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen<string>("tray:desktop-widgets", (event) => {
      const mode = event.payload === "classic" ? "classic" : "dashboard";
      const current = useAppStore.getState().settings;
      void openDesktopWidgets(mode, current.desktopWidgetLayer);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen<{ nav?: string }>("widget:navigate", (event) => {
      const nav = event.payload?.nav;
      if (nav) setNav(nav as Parameters<typeof setNav>[0]);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, [setNav]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen("main:hidden-to-tray", () => {
      try {
        if (sessionStorage.getItem("minimal.trayHint")) return;
        sessionStorage.setItem("minimal.trayHint", "1");
      } catch {
        /* ignore */
      }
      setToast("已放到托盘，提醒会继续。彻底退出请用托盘「退出应用」。");
    }).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, [setToast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT";

      if (e.key === "Escape") {
        selectTask(null);
        return;
      }
      if (!typing) {
        const store = useAppStore.getState();
        for (const action of HOTKEY_ACTIONS.filter((item) => item.scope === "app" && item.id !== "command_palette")) {
          const draft = appHotkeys[action.id];
          if (!draft?.enabled || !matchesAccelerator(e, draft.accelerator)) continue;
          e.preventDefault();
          if (action.id === "countdown_toggle") {
            const running = store.timers.find((timer) => timer.running);
            if (running) void store.pauseTimer(running.id);
            else {
              const paused = [...store.timers]
                .filter((timer) => timer.kind === "task")
                .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
              if (paused) void store.startTimer(paused.id);
              else store.setNav("reminders");
            }
          }
          if (action.id === "new_task") store.openCreateTask();
          if (action.id === "open_today") store.setNav("today");
          if (action.id === "open_ledger") store.setNav("ledger");
          if (action.id === "toggle_privacy") {
            void store.updateSettings({ privacyMode: !store.settings.privacyMode });
          }
          return;
        }
      }

      if (typing) return;

      const visible = filterTasksByView(tasks, nav, tagMap, activeTagId, filter);
      const idx = visible.findIndex((t) => t.id === selectedTaskId);

      if (e.key === "ArrowDown") {
        e.preventDefault();
        const next = visible[Math.min(visible.length - 1, Math.max(0, idx + 1))];
        if (next) selectTask(next.id);
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        const prev = visible[Math.max(0, idx <= 0 ? 0 : idx - 1)];
        if (prev) selectTask(prev.id);
      }
      if (e.key === "Enter" && selectedTaskId) {
        /* already open */
      }
      if (e.key === "Delete" && selectedTaskId) {
        void deleteTask(selectedTaskId);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    tasks,
    nav,
    tagMap,
    activeTagId,
    filter,
    selectedTaskId,
    selectTask,
    deleteTask,
    appHotkeys,
  ]);

  useEffect(() => {
    if (!ready) return;
    void runFullReminderPass().catch(() => undefined);
    const fullTimer = window.setInterval(() => {
      void runFullReminderPassRef.current().catch(() => undefined);
    }, REMINDER_RESYNC_MS);
    const missedTimer = window.setInterval(() => {
      void runMissedOnlyPass().catch(() => undefined);
    }, 60_000);
    return () => {
      window.clearInterval(fullTimer);
      window.clearInterval(missedTimer);
    };
  }, [ready, settings.notifyAhead, settings.privacyMode]);

  useEffect(() => {
    const onPermissionChanged = () => {
      void runFullReminderPassRef.current().catch(() => undefined);
    };
    window.addEventListener("notifications:permission-changed", onPermissionChanged);
    return () => window.removeEventListener("notifications:permission-changed", onPermissionChanged);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const debounce = window.setTimeout(() => {
      void runFullReminderPassRef.current().catch(() => undefined);
    }, 1600);
    return () => window.clearTimeout(debounce);
  }, [ready, tasks]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen<{
      id: string;
      taskId: string;
      title: string;
      body: string;
      firedAt: number;
    }>("native-reminder-fired", (event) => {
      const item = event.payload;
      void ensureReminderRecord({
        taskId: item.taskId,
        title: item.title,
        body: item.body,
        scheduledAt: new Date(item.firedAt).toISOString(),
      }).then(() =>
        window.dispatchEvent(new Event("notifications:changed")),
      );
      void (async () => {
        await setSetting("native_reminder_last_scan_at", String(Date.now()));
        await runFullReminderPassRef.current();
      })().catch(() => undefined);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen<string>("app:data-changed", () => {
      void useAppStore.getState().refreshAll();
    }).then((fn) => { unlisten = fn; });
    return () => unlisten?.();
  }, []);

  useEffect(() => {
    if (!ready) return;
    const deliverLetters = async () => {
      const letters = await fetchDueFutureLetters();
      for (const letter of letters) {
        sendNotification(
          privacySafeNotification(
            useAppStore.getState().settings.privacyMode,
            `一封来自过去的信：${letter.title}`,
            "打开日进·拾光，在“拾光变迁”中查看。",
          ),
        );
        await createNotificationRecord({ title: `拾光变迁 · ${letter.title}`, body: "这封写给未来的信已经抵达。", scheduledAt: letter.deliver_at });
        await markFutureLetterDelivered(letter.id);
      }
      if (letters.length) window.dispatchEvent(new Event("notifications:changed"));
    };
    void deliverLetters().catch(() => undefined);
    const timer = window.setInterval(() => void deliverLetters().catch(() => undefined), 60_000);
    return () => window.clearInterval(timer);
  }, [ready]);

  useEffect(() => {
    const settleSnoozed = async () => {
      try {
        const due = await fetchDueNotifications();
        for (const item of due) {
          sendNotification(
            privacySafeNotification(
              useAppStore.getState().settings.privacyMode,
              item.title,
              item.body,
            ),
          );
          await setNotificationStatus(item.id, "delivered");
        }
        if (due.length) {
          window.dispatchEvent(new Event("notifications:changed"));
        }
      } catch {
        /* ignore notification-center polling errors */
      }
    };
    const timer = window.setInterval(() => void settleSnoozed(), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const dueAt = nextRunningTimerDueAt(timers);
    if (dueAt == null) return;
    const delay = Math.max(0, dueAt - Date.now());
    const tick = window.setTimeout(async () => {
      try {
        const fired = await settleTimers();
        if (!fired.length) {
          await refreshTimers();
          return;
        }

        let granted = await isPermissionGranted();
        if (!granted) {
          const perm = await requestPermission();
          granted = perm === "granted";
        }

        for (const item of fired) {
          const body = item.looped
            ? `「${item.timer.title}」到点了，已开始下一轮`
            : `「${item.timer.title}」倒计时结束`;
          if (granted) {
            sendNotification(
              privacySafeNotification(
                useAppStore.getState().settings.privacyMode,
                "定时提醒",
                body,
              ),
            );
          }
          await createNotificationRecord({
            title: "定时提醒",
            body,
            scheduledAt: new Date().toISOString(),
            status: "delivered",
            kind: "system",
          });
          setToast(body);
        }
        window.dispatchEvent(new Event("notifications:changed"));
        try {
          await invoke("start_timer_ui");
        } catch {
          /* ignore */
        }
      } catch {
        /* ignore */
      }
    }, delay);
    return () => window.clearTimeout(tick);
  }, [timers, settleTimers, refreshTimers, setToast]);

  useEffect(() => {
    if (!ready || !settings.autoBackup) return;
    const backupIntervalMs = 6 * 60 * 60 * 1000;
    const backup = async () => {
      try {
        const [
          { exportBackup, setSetting },
          { appDataDir, join },
          { mkdir, writeTextFile, readDir, remove },
        ] =
          await Promise.all([
            import("@/lib/db"),
            import("@tauri-apps/api/path"),
            import("@tauri-apps/plugin-fs"),
          ]);
        const root = await appDataDir();
        const dir = await join(root, "backups");
        await mkdir(dir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        const path = await join(dir, `auto-backup-${stamp}.json`);
        const payload = await exportBackup();
        await writeTextFile(path, JSON.stringify(payload, null, 2));
        const backups = (await readDir(dir))
          .filter(
            (entry) =>
              entry.isFile && entry.name?.startsWith("auto-backup-"),
          )
          .sort((a, b) => (b.name ?? "").localeCompare(a.name ?? ""));
        for (const old of backups.slice(10)) {
          if (!old.name) continue;
          await remove(await join(dir, old.name));
        }
        const okAt = new Date().toISOString();
        await setSetting("auto_backup_last_ok", okAt);
        await setSetting("auto_backup_last_error", "");
        await setSetting("auto_backup_fail_streak", "0");
        useAppStore.setState((state) => ({
          settings: {
            ...state.settings,
            autoBackupLastOk: okAt,
            autoBackupLastError: null,
            autoBackupFailStreak: 0,
          },
        }));
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error || "未知错误");
        try {
          const { setSetting } = await import("@/lib/db");
          const prev = useAppStore.getState().settings.autoBackupFailStreak;
          const streak = prev + 1;
          await setSetting("auto_backup_last_error", message);
          await setSetting("auto_backup_fail_streak", String(streak));
          useAppStore.setState((state) => ({
            settings: {
              ...state.settings,
              autoBackupLastError: message,
              autoBackupFailStreak: streak,
            },
            // Prompt once when failures start stacking; avoid nagging every interval.
            toast:
              streak === 1 || streak === 3
                ? `自动备份失败：${message}`
                : state.toast,
          }));
        } catch {
          /* ignore secondary persistence errors */
        }
      }
    };
    const lastOkMs = settings.autoBackupLastOk
      ? new Date(settings.autoBackupLastOk).getTime()
      : Number.NaN;
    const dueInMs = Number.isFinite(lastOkMs)
      ? Math.max(30_000, lastOkMs + backupIntervalMs - Date.now())
      : 30_000;
    let interval = 0;
    const firstRun = window.setTimeout(() => {
      void backup();
      interval = window.setInterval(() => void backup(), backupIntervalMs);
    }, dueInMs);
    return () => {
      window.clearTimeout(firstRun);
      if (interval) window.clearInterval(interval);
    };
  }, [ready, settings.autoBackup, settings.autoBackupLastOk]);

  useEffect(() => {
    if (!ready) return;
    const debounce = window.setTimeout(() => {
      const now = Date.now();
      const current = useAppStore.getState().tasks;
      const missed = current.filter((task) => {
        if (task.status !== "pending" || !task.due_date || task.parent_id) {
          return false;
        }
        const due = new Date(
          `${task.due_date}T${task.due_time ?? "23:59"}:00`,
        ).getTime();
        return due < now;
      });
      void Promise.all(missed.map(ensureMissedNotification)).then(() => {
        if (missed.length) {
          window.dispatchEvent(new Event("notifications:changed"));
        }
      });
    }, 800);
    return () => window.clearTimeout(debounce);
  }, [ready, overdueSignature]);

  if (!ready) {
    return <div className="empty-state">加载中…</div>;
  }

  const detailOpen = Boolean(selectedTaskId);
  const toggleNav = () => setNavCollapsed((v) => !v);
  const moduleWorkspace = Boolean(getWorkspaceModule(nav));

  return (
    <div className="app-root" data-privacy={settings.privacyMode ? "on" : "off"}>
      <GlassTitlebar />
      {settings.privacyMode ? (
        <button type="button" className="privacy-mode-notice" onClick={() => setNav("settings")} title="前往设置调整无痕模式">
          无痕模式已开启 · 任务标题已隐藏 · 前往设置
        </button>
      ) : null}
      <div
        className={`app-body ${detailOpen ? "detail-open" : ""} ${navCollapsed ? "nav-collapsed" : ""} ${moduleWorkspace ? "module-focus" : ""}`}
      >
        <NavSidebar onCollapse={() => setNavCollapsed(true)} />
        <MainWorkspace />
        {detailOpen ? <DetailDrawer /> : null}
        {navCollapsed && !moduleWorkspace ? (
          <button
            type="button"
            className="nav-edge-expand"
            title="展开侧栏"
            aria-label="展开侧栏"
            onClick={toggleNav}
          >
            ▸
          </button>
        ) : null}
      </div>
      {!detailOpen && !moduleWorkspace ? <TodayTimeline /> : null}
      <CommandPalette /><KnowledgeLibrary />
      {createTaskOpen ? <CreateTaskDialog /> : null}
      <FocusRecoveryDialog />
      <MorningPlanDialog />
      <OnboardingGuide />
      <DesktopNotificationCards />
      <VersionUpdateNotice />
      {toast ? (
        <div className="toast" role="status" aria-live="polite">
          <span>{toast}</span>
          {canUndo ? (
            <button type="button" className="toast-undo" onClick={() => void undo()}>
              撤销
            </button>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <div className="toast" role="alert" aria-live="assertive" style={{ background: "var(--text-overdue)" }}>
          <span>{error}</span>
          <button
            type="button"
            className="toast-undo"
            onClick={() => {
              useAppStore.setState({ error: null });
              void bootstrap();
            }}
          >
            重试
          </button>
          <button
            type="button"
            className="toast-undo"
            onClick={() => useAppStore.setState({ error: null })}
          >
            关闭
          </button>
        </div>
      ) : null}
      <span style={{ display: "none" }}>{todayDateString()}</span>
    </div>
  );
}
