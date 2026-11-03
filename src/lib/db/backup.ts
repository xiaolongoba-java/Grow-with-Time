import type {
  AppNotification,
  BackupPayload,
  DaySnapshot,
  FocusSession,
  Milestone,
  Project,
  TaskEvent,
  KnowledgeNotebook, KnowledgeMetadata, KnowledgeAsset, KnowledgeLink,
} from "@/types";
import { nowIso } from "@/lib/dates";
import { invoke } from "@tauri-apps/api/core";
import { backupPayloadHas, sanitizeBackupPayload, sanitizePortableSettings, validateBackupPayload } from "@/lib/backup";
import { sanitizeImportedMemoContent } from "@/lib/richText";
import { getDb, withAtomicTransaction, withTransaction } from "./client";
import { fetchTasks } from "./tasks";
import {
  fetchAllAttachments,
  fetchHabitChecks,
  fetchHabits,
  fetchSmartLists,
  fetchTags,
} from "./taxonomy";
import { fetchMemos } from "./memos";
import { fetchMindMaps } from "./mindMaps";
import { fetchFlowcharts } from "./flowcharts";
import { fetchTimers } from "./timers";
import {
  addGoalEntry,
  fetchAchievements,
  fetchGoalEntries,
  fetchGoalMilestones,
  fetchGoals,
  refreshGoalProgress,
} from "./growth";
import {
  fetchAnniversaries,
  fetchDailyReflections,
  fetchFutureLetters,
  fetchInspirationCollections,
  fetchInspirations,
} from "./moments";
import { fetchTaskTemplates } from "./projects";
import { getAllSettings } from "./settings";

const RETIRED_SETTING_KEYS = new Set([
  "karma",
  "karma_base",
  "karma_streak_base",
  "karma_streak_last_date",
  "streak",
  "last_complete_date",
]);

/* Backup */
export async function exportBackup(): Promise<BackupPayload> {
  return withAtomicTransaction(async (db) => {
  const tasks = await fetchTasks(true, db);
  const tags = await fetchTags(db);
  const taskTags = await db.select<{ task_id: string; tag_id: string }[]>(
    "SELECT task_id, tag_id FROM task_tags",
  );
  const attachments = await fetchAllAttachments(db);
  const smartLists = await fetchSmartLists(db);
  const habits = await fetchHabits(db);
  const habitChecks = await fetchHabitChecks(db);
  const habitExceptions = await db.select<Record<string, unknown>[]>("SELECT * FROM habit_exceptions");
  const memos = await fetchMemos({ archived: "all" }, db);
  const mindMaps = await fetchMindMaps(db);
  const flowcharts = await fetchFlowcharts(db);
  const knowledgeNotebooks = await db.select<KnowledgeNotebook[]>("SELECT * FROM knowledge_notebooks");
  const knowledgeMetadata = await db.select<KnowledgeMetadata[]>("SELECT * FROM knowledge_metadata");
  const knowledgeAssets = await db.select<KnowledgeAsset[]>("SELECT * FROM knowledge_assets");
  const knowledgeLinks = await db.select<KnowledgeLink[]>("SELECT * FROM knowledge_links");
  const projects = await db.select<Project[]>("SELECT * FROM projects");
  const taskTemplates = await fetchTaskTemplates(db);
  const notifications = await db.select<AppNotification[]>(
    "SELECT * FROM app_notifications",
  );
  const taskEvents = await db.select<TaskEvent[]>("SELECT * FROM task_events");
  const focusSessions = await db.select<FocusSession[]>(
    "SELECT * FROM focus_sessions",
  );
  const daySnapshots = await db.select<DaySnapshot[]>(
    "SELECT * FROM day_snapshots",
  );
  const milestones = await db.select<Milestone[]>("SELECT * FROM milestones");
  const goals = await fetchGoals(true, db);
  const goalEntries = await fetchGoalEntries(undefined, db);
  const goalMilestones = await fetchGoalMilestones(undefined, db);
  const achievements = await fetchAchievements(db);
  const timers = await fetchTimers(db);
  const dailyReflections = await fetchDailyReflections(db);
  const inspirations = await fetchInspirations(true, db);
  const inspirationCollections = await fetchInspirationCollections(db);
  const futureLetters = await fetchFutureLetters(db);
  const anniversaries = await fetchAnniversaries(db);
  const ledgerCategories = await db.select<Record<string, unknown>[]>("SELECT * FROM ledger_categories");
  const ledgerAccounts = await db.select<Record<string, unknown>[]>("SELECT * FROM ledger_accounts");
  const ledgerTransactions = await db.select<Record<string, unknown>[]>("SELECT * FROM ledger_transactions");
  const ledgerBudgets = await db.select<Record<string, unknown>[]>("SELECT * FROM ledger_budgets");
  const ledgerTags = await db.select<Record<string, unknown>[]>("SELECT * FROM ledger_tags");
  const ledgerTransactionTags = await db.select<Record<string, unknown>[]>(
    "SELECT * FROM ledger_transaction_tags",
  );
  const ledgerRecurring = await db.select<Record<string, unknown>[]>("SELECT * FROM ledger_recurring");
  const ledgerRecurringOccurrences = await db.select<Record<string, unknown>[]>("SELECT * FROM ledger_recurring_occurrences");
  const settings = sanitizePortableSettings(await getAllSettings(db));

  return {
    version: 13,
    exportedAt: nowIso(),
    tasks,
    tags,
    taskTags,
    attachments,
    smartLists,
    habits,
    habitChecks,
    habitExceptions: habitExceptions as unknown as BackupPayload["habitExceptions"],
    memos,
    mindMaps,
    flowcharts,
    knowledgeNotebooks, knowledgeMetadata, knowledgeAssets, knowledgeLinks,
    projects,
    taskTemplates,
    notifications,
    taskEvents,
    focusSessions,
    daySnapshots,
    milestones,
    goals,
    goalEntries,
    goalMilestones,
    achievements,
    timers,
    dailyReflections,
    inspirations,
    inspirationCollections,
    futureLetters,
    anniversaries,
    ledgerCategories,
    ledgerAccounts,
    ledgerTransactions,
    ledgerBudgets,
    ledgerTags,
    ledgerTransactionTags,
    ledgerRecurring,
    ledgerRecurringOccurrences,
    settings,
  };
  }, "read");
}

export async function importBackup(raw: BackupPayload): Promise<void> {
  validateBackupPayload(raw);
  const payload = sanitizeBackupPayload(raw);
  const has = (key: keyof BackupPayload) => backupPayloadHas(raw, key);

  await withTransaction(async () => {
    const statements: { sql: string; params: unknown[] }[] = [];
    const db = {
      execute: async (sql: string, params: unknown[] = []) => {
        statements.push({ sql, params });
        return { rowsAffected: 0, lastInsertId: 0 };
      },
    };
    const restoreLedger = has("ledgerTransactions") && has("ledgerBudgets") && has("ledgerCategories") && has("ledgerAccounts");
    if (restoreLedger) {
      await db.execute("DELETE FROM ledger_recurring_occurrences");
      await db.execute("DELETE FROM ledger_recurring");
      await db.execute("DELETE FROM ledger_transaction_tags");
      await db.execute("DELETE FROM ledger_tags");
      await db.execute("DELETE FROM ledger_transactions");
      await db.execute("DELETE FROM ledger_budgets");
      await db.execute("DELETE FROM ledger_categories");
      await db.execute("DELETE FROM ledger_accounts");
    }
    if (has("anniversaries")) await db.execute("DELETE FROM anniversaries");
    if (has("futureLetters")) await db.execute("DELETE FROM future_letters");
    if (has("inspirations") || has("inspirationCollections")) {
      await db.execute("DELETE FROM inspirations");
      await db.execute("DELETE FROM inspiration_collections");
    }
    if (has("dailyReflections")) await db.execute("DELETE FROM daily_reflections");
    if (has("timers")) await db.execute("DELETE FROM timers");
    if (
      has("achievements") ||
      has("goalMilestones") ||
      has("goalEntries") ||
      has("goals")
    ) {
      await db.execute("DELETE FROM achievements");
      await db.execute("DELETE FROM goal_milestones");
      await db.execute("DELETE FROM goal_entries");
      await db.execute("DELETE FROM goals");
    } else {
      // Legacy backups replace tasks/habits but do not carry their derived
      // goal ledger. Remove the old sources before their owners disappear.
      await db.execute("DELETE FROM goal_entries WHERE source_type IN ('task','habit')");
    }
    if (has("focusSessions")) await db.execute("DELETE FROM focus_sessions");
    if (has("taskEvents")) await db.execute("DELETE FROM task_events");
    if (has("daySnapshots")) await db.execute("DELETE FROM day_snapshots");
    if (has("milestones")) await db.execute("DELETE FROM milestones");
    await db.execute("DELETE FROM habit_checks");
    await db.execute("DELETE FROM habit_exceptions");
    await db.execute("DELETE FROM habits");
    await db.execute("DELETE FROM attachments");
    await db.execute("DELETE FROM task_tags");
    await db.execute("DELETE FROM smart_lists");
    await db.execute("DELETE FROM tags");
    await db.execute("DELETE FROM task_planning_metadata");
    await db.execute("DELETE FROM tasks");
    if (has("memos")) await db.execute("DELETE FROM memos");
    if (has("mindMaps")) await db.execute("DELETE FROM mind_maps");
    if (has("flowcharts")) await db.execute("DELETE FROM flowcharts");
    if (has("knowledgeNotebooks")) await db.execute("DELETE FROM knowledge_notebooks");
    if (has("knowledgeMetadata")) await db.execute("DELETE FROM knowledge_metadata");
    if (has("knowledgeAssets")) await db.execute("DELETE FROM knowledge_assets");
    if (has("knowledgeLinks")) await db.execute("DELETE FROM knowledge_links");
    if (has("notifications")) await db.execute("DELETE FROM app_notifications");
    if (has("taskTemplates")) await db.execute("DELETE FROM task_templates");
    if (has("projects")) await db.execute("DELETE FROM projects");
    await db.execute("DELETE FROM karma_ledger");

  for (const category of payload.ledgerCategories ?? []) {
    await db.execute(`INSERT INTO ledger_categories(id,kind,name,icon,color,sort_order,is_builtin,is_enabled,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [category.id,category.kind,category.name,category.icon,category.color,category.sort_order,category.is_builtin,category.is_enabled,category.created_at]);
  }
  for (const account of payload.ledgerAccounts ?? []) {
    await db.execute(`INSERT INTO ledger_accounts(id,name,kind,color,sort_order,is_enabled,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)`, [account.id,account.name,account.kind,account.color,account.sort_order,account.is_enabled,account.created_at]);
  }
  for (const budget of payload.ledgerBudgets ?? []) {
    await db.execute(`INSERT INTO ledger_budgets(id,month,amount_cents,created_at,updated_at) VALUES($1,$2,$3,$4,$5)`, [budget.id,budget.month,budget.amount_cents,budget.created_at,budget.updated_at]);
  }
  for (const transaction of payload.ledgerTransactions ?? []) {
    await db.execute(`INSERT INTO ledger_transactions(id,type,amount_cents,date,category_id,account_id,note,is_deleted,version,created_at,updated_at,deleted_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [transaction.id,transaction.type,transaction.amount_cents,transaction.date,transaction.category_id,transaction.account_id,transaction.note,transaction.is_deleted,transaction.version,transaction.created_at,transaction.updated_at,transaction.deleted_at]);
  }
  for (const tag of payload.ledgerTags ?? []) {
    await db.execute(
      "INSERT INTO ledger_tags(id,name,color,created_at) VALUES($1,$2,$3,$4)",
      [tag.id, tag.name, tag.color, tag.created_at],
    );
  }
  for (const link of payload.ledgerTransactionTags ?? []) {
    await db.execute(
      "INSERT OR IGNORE INTO ledger_transaction_tags(transaction_id,tag_id) VALUES($1,$2)",
      [link.transaction_id, link.tag_id],
    );
  }
  for (const item of payload.ledgerRecurring ?? []) {
    await db.execute(`INSERT INTO ledger_recurring(id,type,amount_cents,category_id,account_id,note,frequency,anchor_day,next_due_date,is_active,created_at,updated_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [item.id,item.type,item.amount_cents,item.category_id,item.account_id,item.note,item.frequency,item.anchor_day,item.next_due_date,item.is_active,item.created_at,item.updated_at]);
  }
  for (const item of payload.ledgerRecurringOccurrences ?? []) {
    await db.execute(`INSERT INTO ledger_recurring_occurrences(id,recurring_id,due_date,status,transaction_id,resolved_at)
      VALUES($1,$2,$3,$4,$5,$6)`, [item.id,item.recurring_id,item.due_date,item.status,item.transaction_id,item.resolved_at]);
  }

  for (const task of payload.tasks) {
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
        task.end_time ?? null,
        task.sort_order,
        task.created_at,
        task.updated_at,
        task.completed_at,
        task.deleted_at,
        task.parent_id ?? null,
        task.repeat_rule ?? null,
        task.remind_minutes ?? null,
        task.project_id ?? null,
        task.my_day_date ?? null,
        task.blocked_by_id ?? null,
        task.completion_criteria ?? "",
        task.energy_level ?? "medium",
        task.flexible ?? 1,
        task.schedule_locked ?? 0,
        task.actual_minutes ?? 0,
        task.goal_id ?? null,
        task.goal_contribution ?? 1,
        task.generated_from_id ?? null,
      ],
    );
    // Backup tasks already carry the normalized multi-reminder array. Persist
    // it directly instead of re-parsing a database-only JSON column.
    await db.execute(
      `INSERT INTO task_planning_metadata
       (task_id, reminder_minutes_json, estimated_minutes, plan_date, plan_start, plan_end)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT(task_id) DO UPDATE SET
         reminder_minutes_json=excluded.reminder_minutes_json,
         estimated_minutes=excluded.estimated_minutes,
         plan_date=excluded.plan_date,
         plan_start=excluded.plan_start,
         plan_end=excluded.plan_end`,
      [task.id, JSON.stringify(task.reminder_minutes ?? []), task.estimated_minutes ?? null,
        task.plan_date ?? null, task.plan_start ?? null, task.plan_end ?? null],
    );
  }

  for (const tag of payload.tags) {
    await db.execute(
      "INSERT INTO tags (id, name, color, created_at) VALUES ($1,$2,$3,$4)",
      [tag.id, tag.name, tag.color, tag.created_at],
    );
  }
  for (const tt of payload.taskTags) {
    await db.execute(
      "INSERT OR IGNORE INTO task_tags (task_id, tag_id) VALUES ($1,$2)",
      [tt.task_id, tt.tag_id],
    );
  }
  for (const a of payload.attachments) {
    await db.execute(
      "INSERT INTO attachments (id, task_id, kind, name, path, created_at) VALUES ($1,$2,$3,$4,$5,$6)",
      [a.id, a.task_id, a.kind, a.name, a.path, a.created_at],
    );
  }
  for (const s of payload.smartLists) {
    await db.execute(
      "INSERT INTO smart_lists (id, name, filter_json, created_at) VALUES ($1,$2,$3,$4)",
      [s.id, s.name, s.filter_json, s.created_at],
    );
  }
  for (const h of payload.habits) {
    await db.execute(
      "INSERT INTO habits (id, title, target_per_week, created_at, goal_id, goal_contribution, reminder_time) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [h.id, h.title, h.target_per_week, h.created_at, h.goal_id ?? null, h.goal_contribution ?? 1, h.reminder_time ?? null],
    );
  }
  for (const c of payload.habitChecks) {
    await db.execute(
      "INSERT INTO habit_checks (id, habit_id, check_date) VALUES ($1,$2,$3)",
      [c.id, c.habit_id, c.check_date],
    );
  }
  for (const item of payload.habitExceptions ?? []) {
    await db.execute("INSERT INTO habit_exceptions(id,habit_id,exception_date,kind,created_at) VALUES($1,$2,$3,$4,$5)", [item.id,item.habit_id,item.exception_date,item.kind,item.created_at]);
  }
  for (const m of payload.memos ?? []) {
    await db.execute(
      "INSERT INTO memos (id, title, content, pinned, archived, format, created_at, updated_at, kind) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [
        m.id,
        m.title ?? "",
        sanitizeImportedMemoContent(m.content, m.format),
        m.pinned,
        m.archived ?? 0,
        m.format === "richtext" ? "richtext" : "markdown",
        m.created_at,
        m.updated_at,
        m.kind === "note" ? "note" : "memo",
      ],
    );
  }
  for (const map of payload.mindMaps ?? []) {
    await db.execute(
      "INSERT INTO mind_maps(id,title,root_json,pinned,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6)",
      [map.id, map.title, map.root_json, map.pinned ? 1 : 0, map.created_at, map.updated_at],
    );
  }
  for (const chart of payload.flowcharts ?? []) {
    await db.execute(
      "INSERT INTO flowcharts(id,title,graph_json,created_at,updated_at) VALUES($1,$2,$3,$4,$5)",
      [chart.id, chart.title, chart.graph_json, chart.created_at, chart.updated_at],
    );
  }
  for (const n of payload.knowledgeNotebooks ?? []) await db.execute("INSERT INTO knowledge_notebooks(id,name,created_at) VALUES($1,$2,$3)", [n.id,n.name,n.created_at]);
  for (const m of payload.knowledgeMetadata ?? []) await db.execute("INSERT INTO knowledge_metadata(owner_kind,owner_id,notebook_id,tags_json) VALUES($1,$2,$3,$4)", [m.owner_kind,m.owner_id,m.notebook_id,m.tags_json]);
  for (const a of payload.knowledgeAssets ?? []) await db.execute("INSERT INTO knowledge_assets(id,owner_kind,owner_id,name,mime,size,data_url,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)", [a.id,a.owner_kind,a.owner_id,a.name,a.mime,a.size,a.data_url,a.created_at]);
  for (const l of payload.knowledgeLinks ?? []) await db.execute("INSERT INTO knowledge_links(id,source_kind,source_id,target_kind,target_id,created_at) VALUES($1,$2,$3,$4,$5,$6)", [l.id,l.source_kind,l.source_id,l.target_kind,l.target_id,l.created_at]);
  // Keep omitted collections from legacy backups, but remove orphan references.
  for (const [kind, table] of [["memo","memos"],["mind-map","mind_maps"],["flowchart","flowcharts"]] as const) {
    for (const child of ["knowledge_metadata","knowledge_assets"]) await db.execute("DELETE FROM " + child + " WHERE owner_kind=$1 AND owner_id NOT IN (SELECT id FROM " + table + ")", [kind]);
    await db.execute("DELETE FROM knowledge_links WHERE (source_kind=$1 AND source_id NOT IN (SELECT id FROM " + table + ")) OR (target_kind=$1 AND target_id NOT IN (SELECT id FROM " + table + "))", [kind]);
  }
  await db.execute("DELETE FROM knowledge_links WHERE (source_kind='task' AND source_id NOT IN (SELECT id FROM tasks)) OR (target_kind='task' AND target_id NOT IN (SELECT id FROM tasks))");
  await db.execute("UPDATE knowledge_metadata SET notebook_id=NULL WHERE notebook_id NOT IN (SELECT id FROM knowledge_notebooks)");
  for (const project of payload.projects ?? []) {
    await db.execute(
      `INSERT INTO projects
       (id, name, color, due_date, archived, created_at, updated_at, goal, success_criteria)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        project.id,
        project.name,
        project.color,
        project.due_date,
        project.archived,
        project.created_at,
        project.updated_at,
        project.goal ?? "",
        project.success_criteria ?? "",
      ],
    );
  }
  await db.execute("DELETE FROM knowledge_links WHERE (source_kind='project' AND source_id NOT IN (SELECT id FROM projects)) OR (target_kind='project' AND target_id NOT IN (SELECT id FROM projects))");
  for (const template of payload.taskTemplates ?? []) {
    await db.execute(
      `INSERT INTO task_templates
       (id, name, task_json, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5)`,
      [
        template.id,
        template.name,
        template.task_json,
        template.created_at,
        template.updated_at,
      ],
    );
  }
  for (const notification of payload.notifications ?? []) {
    await db.execute(
      `INSERT INTO app_notifications
       (id, task_id, kind, title, body, scheduled_at, status, snoozed_until, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        notification.id,
        notification.task_id,
        notification.kind,
        notification.title,
        notification.body,
        notification.scheduled_at,
        notification.status,
        notification.snoozed_until,
        notification.created_at,
      ],
    );
  }
  for (const event of payload.taskEvents ?? []) {
    await db.execute(
      `INSERT INTO task_events
       (id, task_id, event_type, before_json, after_json, note, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        event.id,
        event.task_id,
        event.event_type,
        event.before_json,
        event.after_json,
        event.note,
        event.created_at,
      ],
    );
  }
  for (const session of payload.focusSessions ?? []) {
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
        session.mode ?? "pomodoro",
        session.note ?? "",
        session.created_at,
      ],
    );
  }
  for (const snapshot of payload.daySnapshots ?? []) {
    await db.execute(
      `INSERT INTO day_snapshots
       (id, plan_date, morning_json, evening_json, planned_minutes,
        completed_minutes, reflection, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        snapshot.id,
        snapshot.plan_date,
        snapshot.morning_json,
        snapshot.evening_json,
        snapshot.planned_minutes,
        snapshot.completed_minutes,
        snapshot.reflection,
        snapshot.created_at,
        snapshot.updated_at,
      ],
    );
  }
  for (const milestone of payload.milestones ?? []) {
    await db.execute(
      `INSERT INTO milestones (id, project_id, title, due_date, completed, created_at)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        milestone.id,
        milestone.project_id,
        milestone.title,
        milestone.due_date,
        milestone.completed,
        milestone.created_at,
      ],
    );
  }
  for (const goal of payload.goals ?? []) {
    await db.execute(
      `INSERT INTO goals
       (id,title,description,icon,color,goal_type,start_date,target_date,start_value,
        target_value,current_value,unit,status,motivation,project_id,weekly_target,
        manual_completion,created_at,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
      [goal.id,goal.title,goal.description,goal.icon,goal.color,goal.goal_type,
       goal.start_date,goal.target_date,goal.start_value,goal.target_value,
       goal.current_value,goal.unit,goal.status,goal.motivation,goal.project_id,
       goal.weekly_target,goal.manual_completion ?? (goal.status === "completed" ? 1 : 0),
       goal.created_at,goal.updated_at],
    );
  }
  for (const entry of payload.goalEntries ?? []) {
    await db.execute(
      `INSERT INTO goal_entries
       (id,goal_id,entry_date,value,source_type,source_id,note,created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [entry.id,entry.goal_id,entry.entry_date,entry.value,entry.source_type,
       entry.source_id,entry.note,entry.created_at],
    );
  }
  for (const milestone of payload.goalMilestones ?? []) {
    await db.execute(
      `INSERT INTO goal_milestones
       (id,goal_id,title,target_value,target_date,completed_at,sort_order,created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [milestone.id,milestone.goal_id,milestone.title,milestone.target_value,
       milestone.target_date,milestone.completed_at,milestone.sort_order,milestone.created_at],
    );
  }
  for (const achievement of payload.achievements ?? []) {
    await db.execute(
      `INSERT INTO achievements
       (id,goal_id,title,description,achieved_at,image_path,source_type,source_id,pinned,created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [achievement.id,achievement.goal_id,achievement.title,achievement.description,
       achievement.achieved_at,achievement.image_path,achievement.source_type,
       achievement.source_id,achievement.pinned,achievement.created_at],
    );
  }
  for (const timer of payload.timers ?? []) {
    await db.execute(
      `INSERT INTO timers
       (id,kind,title,interval_sec,remaining_sec,running,enabled,task_id,ends_at,
        last_fired_at,created_at,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        timer.id, timer.kind, timer.title, timer.interval_sec,
        timer.remaining_sec, timer.running, timer.enabled, timer.task_id,
        timer.ends_at, timer.last_fired_at, timer.created_at, timer.updated_at,
      ],
    );
  }
  for (const item of payload.dailyReflections ?? []) {
    await db.execute(
      `INSERT INTO daily_reflections
       (id,reflection_date,harvest,highlight,mood,tomorrow_note,auto_summary,created_at,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [item.id,item.reflection_date,item.harvest,item.highlight,item.mood,item.tomorrow_note,item.auto_summary,item.created_at,item.updated_at],
    );
  }
  for (const item of payload.inspirationCollections ?? []) {
    await db.execute(
      `INSERT INTO inspiration_collections (id,name,last_used_at,created_at,updated_at)
       VALUES ($1,$2,$3,$4,$5)`,
      [item.id, item.name, item.last_used_at, item.created_at, item.updated_at],
    );
  }
  for (const item of payload.inspirations ?? []) {
    await db.execute(
      `INSERT INTO inspirations (id,content,tags_json,destination,status,collection_id,source_url,created_at,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [item.id,item.content,item.tags_json,item.destination,item.status,item.collection_id ?? null,item.source_url ?? null,item.created_at,item.updated_at],
    );
  }
  for (const item of payload.futureLetters ?? []) {
    await db.execute(
      `INSERT INTO future_letters
       (id,title,content,deliver_at,status,delivered_at,opened_at,created_at,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [item.id,item.title,item.content,item.deliver_at,item.status,item.delivered_at,item.opened_at,item.created_at,item.updated_at],
    );
  }
  for (const item of payload.anniversaries ?? []) {
    await db.execute(
      `INSERT INTO anniversaries
       (id,title,event_date,recur_yearly,note,calendar,lunar_month,lunar_day,lunar_leap,created_at,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        item.id,
        item.title,
        item.event_date,
        item.recur_yearly,
        item.note,
        item.calendar === "lunar" ? "lunar" : "solar",
        item.lunar_month ?? null,
        item.lunar_day ?? null,
        item.lunar_leap ? 1 : 0,
        item.created_at,
        item.updated_at,
      ],
    );
  }
  for (const [key, value] of Object.entries(payload.settings)) {
    if (RETIRED_SETTING_KEYS.has(key)) continue;
    await db.execute(
      "INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      [key, value],
    );
  }
  for (const key of RETIRED_SETTING_KEYS) {
    await db.execute("DELETE FROM settings WHERE key = $1", [key]);
  }
    await invoke("execute_database_batch", { statements });
  });

  if (!has("goalEntries")) {
    for (const task of payload.tasks) {
      if (task.status !== "completed" || !task.goal_id) continue;
      await addGoalEntry({ goal_id: task.goal_id, entry_date: (task.completed_at ?? task.updated_at).slice(0, 10), value: task.goal_contribution || 1, source_type: "task", source_id: task.id, note: task.title });
    }
    const habitsById = new Map(payload.habits.map((habit) => [habit.id, habit]));
    for (const check of payload.habitChecks) {
      const habit = habitsById.get(check.habit_id);
      if (!habit?.goal_id) continue;
      await addGoalEntry({ goal_id: habit.goal_id, entry_date: check.check_date, value: habit.goal_contribution || 1, source_type: "habit", source_id: `${habit.id}:${check.check_date}`, note: habit.title });
    }
  }
  const db = await getDb();
  const retainedGoals = await db.select<{ id: string }[]>("SELECT id FROM goals");
  for (const goal of retainedGoals) await refreshGoalProgress(goal.id);
}
