import type {
  DaySnapshot,
  FocusSession,
  Task,
  TaskDraft,
  TaskEvent,
  TaskUpdate,
} from "@/types";
import {
  createId,
  ensureEndAfterStart,
  nowIso,
} from "@/lib/dates";
import { localDateKey } from "@/lib/growth";
import { getDb, mapTask, saveTaskPlanningMetadata, TASK_SELECT, withAtomicTransaction, type DatabaseClient } from "./client";
import { linkTag } from "./taxonomy";
import { addGoalEntry, refreshGoalProgress, refreshProjectGoals, removeGoalEntryBySource } from "./growth";
import { getSetting, setSetting } from "./settings";
import { isRecyclableGeneratedTask, nextOccurrence, nextRepeatTaskDraft } from "@/lib/repeat";
import { expandIdsWithChildren, selectRestoreIds } from "@/lib/taskTree";

export async function fetchTasks(includeDeleted = false, client?: DatabaseClient): Promise<Task[]> {
  const db = client ?? await getDb();
  const query = includeDeleted
    ? `${TASK_SELECT} ORDER BY tasks.sort_order ASC, tasks.created_at DESC`
    : `${TASK_SELECT} WHERE tasks.deleted_at IS NULL ORDER BY tasks.sort_order ASC, tasks.created_at DESC`;
  const rows = await db.select<Task[]>(query);
  return rows.map(mapTask);
}

export async function fetchTrashTasks(): Promise<Task[]> {
  const db = await getDb();
  const rows = await db.select<Task[]>(
    `${TASK_SELECT} WHERE tasks.deleted_at IS NOT NULL ORDER BY tasks.deleted_at DESC`,
  );
  return rows.map(mapTask);
}

export async function createTask(draft: TaskDraft): Promise<Task> {
  return withAtomicTransaction((db) => createTaskWithinTransaction(draft, db));
}

export async function createTaskWithinTransaction(draft: TaskDraft, db: DatabaseClient): Promise<Task> {
  const timestamp = nowIso();
  const isSubtask = Boolean(draft.parent_id);
  let start: string | null;
  let end: string | null;
  if (isSubtask) {
    start = draft.due_time ?? null;
    end = draft.end_time ?? null;
  } else {
    start = draft.due_time || null;
    end = start
      ? draft.end_time ? ensureEndAfterStart(start, draft.end_time) : null
      : null;
  }

  const task: Task = {
    id: createId(),
    title: draft.title.trim(),
    description: draft.description?.trim() ?? "",
    notes: draft.notes?.trim() ?? "",
    priority: draft.priority ?? 3,
    status: "pending",
    due_date: draft.due_date ?? null,
    due_time: start,
    end_time: end,
    sort_order: Date.now(),
    created_at: timestamp,
    updated_at: timestamp,
    completed_at: null,
    deleted_at: null,
    parent_id: draft.parent_id ?? null,
    repeat_rule: draft.repeat_rule ?? null,
    remind_minutes: draft.remind_minutes ?? null,
    reminder_minutes:
      draft.reminder_minutes ??
      (draft.remind_minutes != null ? [draft.remind_minutes] : []),
    estimated_minutes: draft.estimated_minutes ?? null,
    plan_date: draft.plan_date ?? null,
    plan_start: draft.plan_start ?? null,
    plan_end: draft.plan_end ?? null,
    project_id: draft.project_id ?? null,
    my_day_date: draft.my_day_date ?? null,
    blocked_by_id: draft.blocked_by_id ?? null,
    completion_criteria: draft.completion_criteria ?? "",
    energy_level: draft.energy_level ?? "medium",
    flexible: draft.flexible ?? 1,
    schedule_locked: draft.schedule_locked ?? 0,
    actual_minutes: 0,
    goal_id: draft.goal_id ?? null,
    goal_contribution: draft.goal_contribution ?? 1,
    generated_from_id: draft.generated_from_id ?? null,
  };

  await db.execute(
    `INSERT INTO tasks (
      id, title, description, notes, priority, status,
      due_date, due_time, end_time, sort_order, created_at, updated_at,
      completed_at, deleted_at, parent_id, repeat_rule, remind_minutes,
      project_id, my_day_date,
      blocked_by_id, completion_criteria, energy_level, flexible, schedule_locked,
      actual_minutes, goal_id, goal_contribution, generated_from_id
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)`,
    [
      task.id,
      task.title,
      task.description,
      task.notes,
      task.priority,
      task.status,
      task.due_date,
      task.due_time,
      task.end_time,
      task.sort_order,
      task.created_at,
      task.updated_at,
      task.completed_at,
      task.deleted_at,
      task.parent_id,
      task.repeat_rule,
      task.remind_minutes,
      task.project_id,
      task.my_day_date,
      task.blocked_by_id,
      task.completion_criteria,
      task.energy_level,
      task.flexible,
      task.schedule_locked,
      task.actual_minutes,
      task.goal_id,
      task.goal_contribution,
      task.generated_from_id,
    ],
  );
  await saveTaskPlanningMetadata(task, db);
  await recordTaskEvent(task.id, "created", null, task, "", db);

  if (draft.tagIds?.length) {
    for (const tagId of draft.tagIds) {
      await linkTag(task.id, tagId, db);
    }
  }

  return task;
}

export async function updateTask(
  id: string,
  updates: TaskUpdate,
): Promise<Task | null> {
  return withAtomicTransaction(async (db) => {
    const { task } = await updateTaskWithinTransaction(id, updates, db);
    return task;
  });
}

async function updateTaskWithinTransaction(
  id: string,
  updates: TaskUpdate,
  db: DatabaseClient,
): Promise<{ task: Task | null; spawned: Task | null }> {
  const existing = await db.select<Task[]>(
    `${TASK_SELECT} WHERE tasks.id = $1 LIMIT 1`,
    [id],
  );
  if (existing.length === 0) return { task: null, spawned: null };

  const current = mapTask(existing[0]);
  if (updates.status === "completed" && current.status !== "completed") {
    if (current.blocked_by_id) {
      const blocker = await db.select<{ status: string; deleted_at: string | null }[]>(
        "SELECT status, deleted_at FROM tasks WHERE id=$1 LIMIT 1",
        [current.blocked_by_id],
      );
      if (blocker[0] && !blocker[0].deleted_at && blocker[0].status !== "completed") {
        throw new Error("前置任务尚未完成，暂时不能完成此任务");
      }
    }
    const openChildren = await db.select<{ count: number }[]>(
      "SELECT COUNT(*) count FROM tasks WHERE parent_id=$1 AND deleted_at IS NULL AND status NOT IN ('completed','cancelled')",
      [id],
    );
    if ((openChildren[0]?.count ?? 0) > 0) {
      throw new Error("请先完成或取消全部子任务");
    }
  }
  const next: Task = {
    ...current,
    ...updates,
    updated_at: nowIso(),
  };
  if (updates.remind_minutes !== undefined && updates.reminder_minutes === undefined) {
    next.reminder_minutes =
      updates.remind_minutes == null ? [] : [updates.remind_minutes];
  }

  if (updates.status === "completed" && current.status !== "completed") {
    next.completed_at = nowIso();
  }
  if (current.status === "completed" && next.status !== "completed") {
    next.completed_at = null;
  }

  await db.execute(
    `UPDATE tasks SET
      title=$1, description=$2, notes=$3, priority=$4, status=$5,
      due_date=$6, due_time=$7, end_time=$8, updated_at=$9, completed_at=$10,
      parent_id=$11, repeat_rule=$12, remind_minutes=$13, sort_order=$14,
      project_id=$15, my_day_date=$16, blocked_by_id=$17,
      completion_criteria=$18, energy_level=$19, flexible=$20,
      schedule_locked=$21, actual_minutes=$22, goal_id=$23, goal_contribution=$24
    WHERE id=$25`,
    [
      next.title,
      next.description,
      next.notes,
      next.priority,
      next.status,
      next.due_date,
      next.due_time,
      next.end_time,
      next.updated_at,
      next.completed_at,
      next.parent_id,
      next.repeat_rule,
      next.remind_minutes,
      next.sort_order,
      next.project_id,
      next.my_day_date,
      next.blocked_by_id,
      next.completion_criteria,
      next.energy_level,
      next.flexible,
      next.schedule_locked,
      next.actual_minutes,
      next.goal_id,
      next.goal_contribution,
      id,
    ],
  );
  await saveTaskPlanningMetadata(next, db);
  await recordTaskEvent(id, "updated", current, next, "", db);
  const goalLinkChanged =
    current.goal_id !== next.goal_id ||
    current.goal_contribution !== next.goal_contribution;
  if (current.status === "completed" && goalLinkChanged && current.goal_id) {
    await removeGoalEntryBySource(current.goal_id, "task", current.id, db);
  }
  if (
    next.goal_id &&
    next.status === "completed" &&
    (current.status !== "completed" || goalLinkChanged)
  ) {
    await addGoalEntry({
      goal_id: next.goal_id,
      entry_date: localDateKey(new Date(next.completed_at ?? nowIso())),
      value: next.goal_contribution || 1,
      source_type: "task",
      source_id: next.id,
      note: next.title,
    }, db);
  } else if (current.goal_id && current.status === "completed" && next.status !== "completed") {
    await removeGoalEntryBySource(current.goal_id, "task", current.id, db);
  }
  const affectedProjectIds = new Set(
    [current.project_id, next.project_id].filter((value): value is string => Boolean(value)),
  );
  for (const projectId of affectedProjectIds) {
    await refreshProjectGoals(projectId, db);
  }

  let spawned: Task | null = null;
  if (current.status === "completed" && next.status !== "completed") {
    await recycleGeneratedOccurrences(current, db);
  } else if (current.status !== "completed" && next.status === "completed") {
    spawned = await spawnRepeatOccurrence(current, db);
  }

  if (next.parent_id && current.status !== next.status) {
    const parents = await db.select<Task[]>(`${TASK_SELECT} WHERE tasks.id=$1 LIMIT 1`, [next.parent_id]);
    const parent = parents[0] ? mapTask(parents[0]) : null;
    if (parent) {
      if (next.status === "completed" && parent.status !== "completed") {
        const remaining = await db.select<{ count: number }[]>(
          "SELECT COUNT(*) count FROM tasks WHERE parent_id=$1 AND deleted_at IS NULL AND status NOT IN ('completed','cancelled')",
          [parent.id],
        );
        if ((remaining[0]?.count ?? 0) === 0) await updateTaskWithinTransaction(parent.id, { status: "completed" }, db);
      } else if (current.status === "completed" && next.status !== "completed" && parent.status === "completed") {
        await updateTaskWithinTransaction(parent.id, { status: "pending" }, db);
      }
    }
  }

  return { task: next, spawned };
}

export async function recordTaskEvent(
  taskId: string,
  eventType: string,
  before: unknown,
  after: unknown,
  note = "",
  client?: DatabaseClient,
): Promise<void> {
  const db = client ?? await getDb();
  await db.execute(
    `INSERT INTO task_events
      (id, task_id, event_type, before_json, after_json, note, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [
      createId(),
      taskId,
      eventType,
      before == null ? null : JSON.stringify(before),
      after == null ? null : JSON.stringify(after),
      note,
      nowIso(),
    ],
  );
}

export async function fetchTaskEvents(taskId: string): Promise<TaskEvent[]> {
  const db = await getDb();
  return db.select<TaskEvent[]>(
    `SELECT * FROM task_events
     WHERE task_id = $1 ORDER BY created_at DESC LIMIT 100`,
    [taskId],
  );
}

export async function startFocusSession(
  taskId: string | null,
  mode: FocusSession["mode"] = "pomodoro",
): Promise<FocusSession> {
  const db = await getDb();
  const stamp = nowIso();
  const session: FocusSession = {
    id: createId(),
    task_id: taskId,
    started_at: stamp,
    ended_at: null,
    duration_sec: 0,
    interruption_reason: null,
    mode,
    note: "",
    created_at: stamp,
  };
  await db.execute(
    `INSERT INTO focus_sessions
      (id, task_id, started_at, ended_at, duration_sec, interruption_reason, mode, note, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      session.id,
      session.task_id,
      session.started_at,
      session.ended_at,
      session.duration_sec,
      session.interruption_reason,
      session.mode,
      session.note,
      session.created_at,
    ],
  );
  return session;
}

export async function finishFocusSession(
  id: string,
  interruptionReason?: string | null,
  endedAt = nowIso(),
  note = "",
): Promise<boolean> {
  return withAtomicTransaction(async (db) => {
    const rows = await db.select<FocusSession[]>(
      "SELECT * FROM focus_sessions WHERE id = $1 LIMIT 1",
      [id],
    );
    if (!rows.length || rows[0].ended_at) return false;
    const session = rows[0];
    const endedMs = new Date(endedAt).getTime();
    const startedMs = new Date(session.started_at).getTime();
    const ended = Number.isFinite(endedMs) ? endedAt : nowIso();
    const durationSec =
      Number.isFinite(endedMs) && Number.isFinite(startedMs)
        ? Math.max(0, Math.round((endedMs - startedMs) / 1000))
        : 0;
    const result = await db.execute(
      `UPDATE focus_sessions
       SET ended_at = $1, duration_sec = $2, interruption_reason = $3, note = $4
       WHERE id = $5 AND ended_at IS NULL`,
      [ended, durationSec, interruptionReason ?? null, note.trim(), id],
    );
    if (!result.rowsAffected) return false;
    if (session.task_id && durationSec > 0) {
      const minutes = Math.max(1, Math.round(durationSec / 60));
      await db.execute(
        `UPDATE tasks
         SET actual_minutes = COALESCE(actual_minutes, 0) + $1,
             updated_at = $2
         WHERE id = $3`,
        [minutes, ended, session.task_id],
      );
      await recordTaskEvent(
        session.task_id,
        "time_logged",
        null,
        { minutes, interruptionReason: interruptionReason ?? null },
        "",
        db,
      );
      const taskRows = await db.select<Task[]>(
        `${TASK_SELECT} WHERE tasks.id = $1 LIMIT 1`,
        [session.task_id],
      );
      const task = taskRows[0] ? mapTask(taskRows[0]) : null;
      if (task?.goal_id) {
        await addGoalEntry({
          goal_id: task.goal_id,
          entry_date: localDateKey(new Date(ended)),
          value: minutes,
          source_type: "focus",
          source_id: id,
          note: `专注：${task.title}`,
        }, db);
      }
    }
    return true;
  });
}

export async function fetchOpenFocusSessions(): Promise<FocusSession[]> {
  const db = await getDb();
  return db.select<FocusSession[]>(
    "SELECT * FROM focus_sessions WHERE ended_at IS NULL ORDER BY started_at DESC",
  );
}

const STALE_OPEN_FOCUS_MS = 12 * 60 * 60 * 1000;

/** Close leftover focus rows that can no longer be continued. */
export async function abandonStaleOpenFocusSessions(
  nowMs = Date.now(),
  maxAgeMs = STALE_OPEN_FOCUS_MS,
): Promise<number> {
  const open = await fetchOpenFocusSessions();
  let closed = 0;
  for (const session of open) {
    const started = Date.parse(session.started_at);
    if (Number.isFinite(started) && nowMs - started < maxAgeMs) continue;
    const endedAt = Number.isFinite(started)
      ? new Date(started).toISOString()
      : session.started_at;
    try {
      await finishFocusSession(session.id, "异常退出，已放弃", endedAt);
      closed += 1;
    } catch {
      /* retry on next launch */
    }
  }
  return closed;
}

export async function fetchFocusSessions(
  taskId?: string,
): Promise<FocusSession[]> {
  const db = await getDb();
  return taskId
    ? db.select<FocusSession[]>(
        "SELECT * FROM focus_sessions WHERE task_id = $1 ORDER BY started_at DESC",
        [taskId],
      )
    : db.select<FocusSession[]>(
        "SELECT * FROM focus_sessions ORDER BY started_at DESC LIMIT 500",
      );
}

export async function updateFocusSessionNote(id: string, note: string): Promise<void> {
  const db = await getDb();
  await db.execute("UPDATE focus_sessions SET note=$1 WHERE id=$2 AND ended_at IS NOT NULL", [note.trim(), id]);
}

export async function saveDaySnapshot(
  planDate: string,
  tasks: Task[],
  phase: "morning" | "evening",
  reflection?: string,
): Promise<DaySnapshot> {
  const db = await getDb();
  const existing = await db.select<DaySnapshot[]>(
    "SELECT * FROM day_snapshots WHERE plan_date = $1 LIMIT 1",
    [planDate],
  );
  const stamp = nowIso();
  const plannedMinutes = tasks.reduce(
    (sum, task) => sum + (task.estimated_minutes ?? 0),
    0,
  );
  const completedMinutes = tasks
    .filter((task) => task.status === "completed")
    .reduce(
      (sum, task) =>
        sum + (task.actual_minutes || task.estimated_minutes || 0),
      0,
    );
  const serialized = JSON.stringify(
    tasks.map((task) => ({
      id: task.id,
      title: task.title,
      status: task.status,
      estimated_minutes: task.estimated_minutes,
      actual_minutes: task.actual_minutes,
    })),
  );
  if (existing.length) {
    await db.execute(
      `UPDATE day_snapshots SET
       evening_json = CASE WHEN $1 = 'evening' THEN $2 ELSE evening_json END,
       morning_json = CASE WHEN $1 = 'morning' THEN $2 ELSE morning_json END,
       planned_minutes = $3, completed_minutes = $4,
       reflection = COALESCE($5, reflection),
       updated_at = $6 WHERE plan_date = $7`,
      [
        phase,
        serialized,
        plannedMinutes,
        completedMinutes,
        reflection ?? null,
        stamp,
        planDate,
      ],
    );
  } else {
    await db.execute(
      `INSERT INTO day_snapshots
       (id, plan_date, morning_json, evening_json, planned_minutes,
        completed_minutes, reflection, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        createId(),
        planDate,
        phase === "morning" ? serialized : "[]",
        phase === "evening" ? serialized : null,
        plannedMinutes,
        completedMinutes,
        reflection ?? "",
        stamp,
        stamp,
      ],
    );
  }
  return (
    await db.select<DaySnapshot[]>(
      "SELECT * FROM day_snapshots WHERE plan_date = $1 LIMIT 1",
      [planDate],
    )
  )[0];
}

export async function fetchDaySnapshots(): Promise<DaySnapshot[]> {
  const db = await getDb();
  return db.select<DaySnapshot[]>(
    "SELECT * FROM day_snapshots ORDER BY plan_date DESC LIMIT 90",
  );
}

export async function reorderTasks(
  orderedIds: string[],
): Promise<void> {
  const base = Date.now();
  await withAtomicTransaction(async (db) => {
    for (let i = 0; i < orderedIds.length; i++) {
      await db.execute("UPDATE tasks SET sort_order=$1, updated_at=$2 WHERE id=$3", [
        base + i, nowIso(), orderedIds[i],
      ]);
    }
  });
}

export async function batchSetTaskStatus(
  ids: string[],
  status: Task["status"],
): Promise<void> {
  if (!ids.length) return;
  if (status === "completed" || status === "pending") {
    await withAtomicTransaction(async (db) => {
      for (const id of ids) {
        const existing = await db.select<Task[]>(
          `${TASK_SELECT} WHERE tasks.id = $1 LIMIT 1`, [id],
        );
        if (!existing.length) continue;
        const current = mapTask(existing[0]);
        if (status === "completed" && current.status !== "completed") {
          await toggleTaskCompleteWithinTransaction(id, db);
        } else if (status === "pending" && current.status === "completed") {
          await toggleTaskCompleteWithinTransaction(id, db);
        } else if (current.status !== status) {
          await updateTaskWithinTransaction(id, { status }, db);
        }
      }
    });
    return;
  }
  const stamp = nowIso();
  await withAtomicTransaction(async (db) => {
    for (const id of ids) {
      await db.execute(
        `UPDATE tasks SET status=$1, updated_at=$2,
         completed_at=CASE WHEN $1='completed' THEN $2 ELSE NULL END
         WHERE id=$3`,
        [status, stamp, id],
      );
    }
    for (const id of ids) {
      await recordTaskEvent(id, "batch_status", null, { status }, "", db);
    }
  });
}

async function loadTaskFamily(ids: string[], client?: DatabaseClient): Promise<string[]> {
  const db = client ?? await getDb();
  const rows = await db.select<{ id: string; parent_id: string | null }[]>(
    "SELECT id, parent_id FROM tasks",
  );
  return expandIdsWithChildren(ids, rows);
}

export async function batchSoftDeleteTasks(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const stamp = nowIso();
  await withAtomicTransaction(async (db) => {
    const targetIds = await loadTaskFamily(ids, db);
    for (const id of targetIds) {
      await db.execute(
        "UPDATE tasks SET deleted_at=$1, updated_at=$1 WHERE id=$2 AND deleted_at IS NULL",
        [stamp, id],
      );
    }
    for (const id of targetIds) {
      await recordTaskEvent(id, "deleted", null, null, "", db);
    }
  });
}

export async function batchRestoreTasks(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await withAtomicTransaction(async (db) => {
    const placeholders = ids.map((_, index) => `$${index + 1}`).join(",");
    const roots = await db.select<{ id: string; deleted_at: string | null }[]>(
      `SELECT id, deleted_at FROM tasks WHERE id IN (${placeholders})`, ids,
    );
    if (!roots.some((row) => row.deleted_at)) return;
    const familyIds = await loadTaskFamily(ids, db);
    const familyPlaceholders = familyIds.map((_, index) => `$${index + 1}`).join(",");
    const family = await db.select<{ id: string; deleted_at: string | null }[]>(
      `SELECT id, deleted_at FROM tasks WHERE id IN (${familyPlaceholders})`, familyIds,
    );
    const targetIds = selectRestoreIds(roots, family);
    for (const id of targetIds) {
      await db.execute(
        "UPDATE tasks SET deleted_at=NULL, updated_at=$1 WHERE id=$2",
        [nowIso(), id],
      );
    }
  });
}

export async function toggleTaskComplete(
  id: string,
): Promise<{ task: Task | null; spawned: Task | null }> {
  return withAtomicTransaction((db) => toggleTaskCompleteWithinTransaction(id, db));
}

async function toggleTaskCompleteWithinTransaction(
  id: string,
  db: DatabaseClient,
): Promise<{ task: Task | null; spawned: Task | null }> {
  const existing = await db.select<Task[]>(
    `${TASK_SELECT} WHERE tasks.id = $1 LIMIT 1`,
    [id],
  );
  if (existing.length === 0) return { task: null, spawned: null };
  const current = mapTask(existing[0]);
  return updateTaskWithinTransaction(id, {
    status: current.status === "completed" ? "pending" : "completed",
  }, db);
}

async function spawnRepeatOccurrence(source: Task, db: DatabaseClient): Promise<Task | null> {
  if (!source.repeat_rule || source.parent_id !== null) return null;
  const draft = nextRepeatTaskDraft(source, new Date());
  if (!draft) return null;
  const tags = await db.select<{ tag_id: string }[]>(
    "SELECT tag_id FROM task_tags WHERE task_id = $1",
    [source.id],
  );
  const existing = await db.select<Task[]>(
    `${TASK_SELECT} WHERE tasks.generated_from_id=$1 AND tasks.due_date=$2 AND tasks.deleted_at IS NULL LIMIT 1`,
    [source.id, draft.due_date],
  );
  if (existing[0]) return mapTask(existing[0]);
  try {
    return await createTaskWithinTransaction({
      ...draft,
      generated_from_id: source.id,
      tagIds: tags.map((row) => row.tag_id),
    }, db);
  } catch (error) {
    const raced = await db.select<Task[]>(
      `${TASK_SELECT} WHERE tasks.generated_from_id=$1 AND tasks.due_date=$2 AND tasks.deleted_at IS NULL LIMIT 1`,
      [source.id, draft.due_date],
    );
    if (raced[0]) return mapTask(raced[0]);
    throw error;
  }
}

async function recycleGeneratedOccurrences(source: Task, db: DatabaseClient): Promise<void> {
  const reference = new Date(source.completed_at ?? nowIso());
  const draft = nextRepeatTaskDraft(source, reference);
  if (!draft?.due_date) return;
  const expected = { due_date: draft.due_date, due_time: draft.due_time ?? null };
  const linked = await db.select<Task[]>(
    `${TASK_SELECT} WHERE tasks.generated_from_id = $1 AND tasks.deleted_at IS NULL`,
    [source.id],
  );
  for (const item of linked.map(mapTask)) {
    if (!isRecyclableGeneratedTask(item, source, expected)) continue;
    await db.execute("DELETE FROM task_tags WHERE task_id=$1", [item.id]);
    await db.execute("DELETE FROM task_planning_metadata WHERE task_id=$1", [item.id]);
    await db.execute("DELETE FROM attachments WHERE task_id=$1", [item.id]);
    await db.execute("DELETE FROM tasks WHERE id=$1", [item.id]);
  }
}

export async function softDeleteTask(id: string): Promise<void> {
  await batchSoftDeleteTasks([id]);
}

export async function restoreTask(id: string): Promise<void> {
  await batchRestoreTasks([id]);
}

export async function purgeTrash(): Promise<number> {
  return withAtomicTransaction(async (db) => {
    const before = await db.select<{ count: number }[]>(
      "SELECT COUNT(*) as count FROM tasks WHERE deleted_at IS NOT NULL",
    );
    const trash = "SELECT id FROM tasks WHERE deleted_at IS NOT NULL";
    const affectedGoals = await db.select<{ goal_id: string }[]>(
      `SELECT DISTINCT goal_id FROM goal_entries
       WHERE source_type='task' AND source_id IN (${trash})`,
    );
    const affectedProjects = await db.select<{ project_id: string }[]>(
      `SELECT DISTINCT project_id FROM tasks
       WHERE deleted_at IS NOT NULL AND project_id IS NOT NULL`,
    );
    await db.execute(
      `DELETE FROM attachments WHERE task_id IN (${trash})`,
    );
    await db.execute(
      `DELETE FROM task_tags WHERE task_id IN (${trash})`,
    );
    await db.execute(
      `DELETE FROM task_planning_metadata WHERE task_id IN (${trash})`,
    );
    await db.execute(
      `DELETE FROM task_events WHERE task_id IN (${trash})`,
    );
    await db.execute(
      `UPDATE focus_sessions SET task_id = NULL WHERE task_id IN (${trash})`,
    );
    await db.execute(
      `DELETE FROM goal_entries WHERE source_type = 'task' AND source_id IN (${trash})`,
    );
    await db.execute(
      `UPDATE app_notifications SET task_id = NULL WHERE task_id IN (${trash})`,
    );
    await db.execute(
      `UPDATE tasks SET blocked_by_id=NULL
       WHERE deleted_at IS NULL AND blocked_by_id IN (${trash})`,
    );
    await db.execute(
      `UPDATE tasks SET generated_from_id=NULL
       WHERE deleted_at IS NULL AND generated_from_id IN (${trash})`,
    );
    await db.execute("DELETE FROM tasks WHERE deleted_at IS NOT NULL");
    for (const row of affectedGoals) await refreshGoalProgress(row.goal_id, db);
    for (const row of affectedProjects) await refreshProjectGoals(row.project_id, db);
    return before[0]?.count ?? 0;
  });
}

const GENERATED_FROM_BACKFILL_KEY = "generated_from_backfill_v1";

export async function backfillGeneratedFromIds(): Promise<number> {
  if ((await getSetting(GENERATED_FROM_BACKFILL_KEY)) === "1") return 0;
  let updated = 0;
  await withAtomicTransaction(async (db) => {
    const tasks = await fetchTasks(true, db);
    const completedRepeats = tasks.filter(
      (item) =>
        item.status === "completed" &&
        item.repeat_rule &&
        !item.parent_id &&
        !item.deleted_at,
    );
    for (const source of completedRepeats) {
      const expected = nextOccurrence(source);
      if (!expected) continue;
      const matches = tasks.filter(
        (item) =>
          !item.generated_from_id &&
          item.id !== source.id &&
          !item.parent_id &&
          !item.deleted_at &&
          item.status !== "completed" &&
          item.title === source.title &&
          item.due_date === expected.due_date &&
          (item.due_time ?? null) === (expected.due_time ?? null) &&
          item.repeat_rule === source.repeat_rule,
      );
      if (matches.length !== 1) continue;
      await db.execute(
        "UPDATE tasks SET generated_from_id = $1 WHERE id = $2 AND generated_from_id IS NULL",
        [source.id, matches[0].id],
      );
      updated += 1;
    }
    await setSetting(GENERATED_FROM_BACKFILL_KEY, "1", db);
  });
  return updated;
}
