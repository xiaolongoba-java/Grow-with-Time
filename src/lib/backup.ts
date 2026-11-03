import type { BackupPayload, Task, TaskPriority, TaskStatus } from "@/types";
import { parseMindNode } from "@/lib/mindMap";
import { parseFlowGraph } from "@/lib/flowchart";
import { inspectKnowledgeBackup } from "@/lib/knowledgeBackup";

export const BACKUP_PAYLOAD_VERSIONS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] as const;

const LEGACY_KARMA_SETTING_KEYS = [
  "karma",
  "karma_base",
  "karma_streak_base",
  "karma_streak_last_date",
  "streak",
  "last_complete_date",
] as const;

const PORTABLE_SETTING_KEYS = new Set([
  "theme",
  "notify_ahead",
  "autostart",
  "privacy_mode",
  "auto_backup",
  "desktop_widget_mode",
  "desktop_widget_layer",
  "onboarding_complete",
  "ledger_default_budget_cents",
  "ledger_default_expense_category_id",
  "ledger_default_income_category_id",
  "ledger_default_account_id",
  "ledger_hide_amount",
  "hotkey.quick_add.enabled",
  "hotkey.quick_add.accelerator",
  "hotkey.inspiration.enabled",
  "hotkey.inspiration.accelerator",
  "hotkey.ledger.quick_add.enabled",
  "hotkey.ledger.quick_add.accelerator",
  "hotkey.command_palette.enabled",
  "hotkey.command_palette.accelerator",
  "hotkey.countdown.enabled",
  "hotkey.countdown.accelerator",
  "hotkey.countdown_toggle.enabled",
  "hotkey.countdown_toggle.accelerator",
  "hotkey.new_task.enabled",
  "hotkey.new_task.accelerator",
  "hotkey.open_today.enabled",
  "hotkey.open_today.accelerator",
  "hotkey.open_ledger.enabled",
  "hotkey.open_ledger.accelerator",
  "hotkey.toggle_privacy.enabled",
  "hotkey.toggle_privacy.accelerator",
  "inspiration.last_collection_id",
  "focus_work_minutes", "focus_short_break_minutes", "focus_long_break_minutes",
  "focus_cycles_before_long_break", "focus_auto_start_next",
  "focus_idle_pause", "focus_idle_minutes", "board_group_by",
]);

export function sanitizePortableSettings(
  settings: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(settings).filter(([key]) => PORTABLE_SETTING_KEYS.has(key)),
  );
}

export function backupHasLegacyKarma(payload: BackupPayload): boolean {
  if (Object.prototype.hasOwnProperty.call(payload, "karmaLedger")) return true;
  return LEGACY_KARMA_SETTING_KEYS.some((key) => key in payload.settings);
}

const TASK_STATUSES: TaskStatus[] = [
  "draft",
  "pending",
  "in_progress",
  "waiting",
  "blocked",
  "completed",
  "cancelled",
];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type BackupIntegrityReport = {
  errors: string[];
  warnings: string[];
};

/** True when the backup JSON object own-property exists (missing keys must not wipe data). */
export function backupPayloadHas(
  payload: BackupPayload,
  key: keyof BackupPayload,
): boolean {
  return Object.prototype.hasOwnProperty.call(payload, key);
}

export function validateBackupPayload(payload: unknown): BackupPayload {
  if (!payload || typeof payload !== "object") {
    throw new Error("备份文件格式无效");
  }
  const data = payload as Partial<BackupPayload>;
  if (
    typeof data.version !== "number" ||
    !BACKUP_PAYLOAD_VERSIONS.includes(
      data.version as (typeof BACKUP_PAYLOAD_VERSIONS)[number],
    )
  ) {
    throw new Error(`不支持的备份版本：${String(data.version)}`);
  }
  const requiredCollections = [
    ["tasks", data.tasks],
    ["tags", data.tags],
    ["taskTags", data.taskTags],
    ["attachments", data.attachments],
    ["smartLists", data.smartLists],
    ["habits", data.habits],
    ["habitChecks", data.habitChecks],
  ] as const;
  const missingCollections = requiredCollections
    .filter(([, value]) => !Array.isArray(value))
    .map(([key]) => key);
  if (missingCollections.length) {
    throw new Error(`备份缺少必要数据集合：${missingCollections.join("、")}`);
  }
  if (data.mindMaps !== undefined && !Array.isArray(data.mindMaps)) {
    throw new Error("思维导图备份格式无效");
  }
  if (data.flowcharts !== undefined && !Array.isArray(data.flowcharts)) {
    throw new Error("流程图备份格式无效");
  }
  if (!data.settings || typeof data.settings !== "object") {
    throw new Error("备份缺少设置数据");
  }
  if (typeof data.exportedAt !== "string" || !data.exportedAt) {
    throw new Error("备份缺少导出时间");
  }
  const report = inspectBackupPayload(data as BackupPayload);
  if (report.errors.length) {
    throw new Error(report.errors.slice(0, 8).join("；"));
  }
  return data as BackupPayload;
}

function isYmd(value: string | null | undefined): boolean {
  if (!value) return true;
  if (!DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
}

function collectIds(items: { id?: string }[] | undefined, label: string, errors: string[]): Set<string> {
  const ids = new Set<string>();
  for (const item of items ?? []) {
    if (!item?.id || typeof item.id !== "string") {
      errors.push(`${label}缺少 id`);
      continue;
    }
    if (ids.has(item.id)) errors.push(`${label}存在重复 id：${item.id}`);
    ids.add(item.id);
  }
  return ids;
}

export function inspectBackupPayload(payload: BackupPayload): BackupIntegrityReport {
  const errors: string[] = inspectKnowledgeBackup(payload);
  const warnings: string[] = [];
  const taskIds = collectIds(payload.tasks, "任务", errors);
  const tagIds = collectIds(payload.tags, "标签", errors);
  const projectIds = collectIds(payload.projects, "项目", errors);
  const goalIds = collectIds(payload.goals, "成长目标", errors);
  const habitIds = collectIds(payload.habits, "习惯", errors);
  collectIds(payload.mindMaps, "思维导图", errors);
  for (const map of payload.mindMaps ?? []) {
    if (!map || typeof map.title !== "string" || typeof map.root_json !== "string") {
      errors.push(`思维导图 ${map?.id ?? "?"} 的标题或内容无效`);
      continue;
    }
    try { parseMindNode(map.root_json); }
    catch { errors.push(`思维导图 ${map.id} 的节点结构无效`); }
  }
  collectIds(payload.flowcharts, "流程图", errors);
  for (const chart of payload.flowcharts ?? []) {
    if (!chart || typeof chart.title !== "string" || typeof chart.graph_json !== "string") {
      errors.push(`流程图 ${chart?.id ?? "?"} 的标题或内容无效`);
      continue;
    }
    try { parseFlowGraph(chart.graph_json); }
    catch { errors.push(`流程图 ${chart.id} 的节点结构无效`); }
  }
  const exceptionKeys = new Set<string>();
  for (const item of payload.habitExceptions ?? []) {
    if (!habitIds.has(item.habit_id)) errors.push(`习惯请假 ${item.id} 引用了不存在的习惯`);
    if (!isYmd(item.exception_date) || !item.exception_date) errors.push(`习惯请假 ${item.id} 日期无效`);
    const key = `${item.habit_id}\u0000${item.exception_date}`;
    if (exceptionKeys.has(key)) errors.push(`习惯请假重复：${item.habit_id} ${item.exception_date}`);
    exceptionKeys.add(key);
  }
  const notificationKeys = new Set<string>();
  for (const item of payload.notifications ?? []) {
    if (!item.task_id || !item.scheduled_at) continue;
    const key = `${item.task_id}\u0000${item.kind}\u0000${item.scheduled_at}`;
    if (notificationKeys.has(key)) errors.push(`通知备份存在重复投递记录：${item.task_id}`);
    notificationKeys.add(key);
  }
  const ledgerKeys = (["ledgerCategories", "ledgerAccounts", "ledgerTransactions", "ledgerBudgets"] as const)
    .filter((key) => backupPayloadHas(payload, key));
  if (ledgerKeys.length > 0 && ledgerKeys.length < 4) {
    errors.push("账本备份必须同时包含分类、账户、交易和预算，不能分段覆盖");
  }
  if (ledgerKeys.length === 4) {
    const categories = payload.ledgerCategories ?? [];
    const accounts = payload.ledgerAccounts ?? [];
    const categoryIds = new Set(categories.map((item) => Number(item.id)));
    const accountIds = new Set(accounts.map((item) => Number(item.id)));
    for (const transaction of payload.ledgerTransactions ?? []) {
      if (!categoryIds.has(Number(transaction.category_id))) errors.push(`账目 ${String(transaction.id)} 引用了不存在的分类`);
      if (!accountIds.has(Number(transaction.account_id))) errors.push(`账目 ${String(transaction.id)} 引用了不存在的账户`);
      if (!['expense', 'income'].includes(String(transaction.type))) errors.push(`账目 ${String(transaction.id)} 的收支类型无效`);
      if (!Number.isSafeInteger(Number(transaction.amount_cents)) || Number(transaction.amount_cents) <= 0) errors.push(`账目 ${String(transaction.id)} 的金额无效`);
      const category = categories.find((item) => Number(item.id) === Number(transaction.category_id));
      if (category && String(category.kind) !== String(transaction.type)) errors.push(`账目 ${String(transaction.id)} 的分类与收支类型不一致`);
    }
  }
  if ((payload.ledgerRecurring?.length || payload.ledgerRecurringOccurrences?.length) && ledgerKeys.length !== 4) {
    errors.push("定期交易备份需要同时包含账本分类、账户、交易和预算");
  }
  const recurringIds = new Set((payload.ledgerRecurring ?? []).map((item) => Number(item.id)));
  for (const item of payload.ledgerRecurringOccurrences ?? []) {
    if (!recurringIds.has(Number(item.recurring_id))) errors.push(`定期交易待确认项 ${String(item.id)} 引用了不存在的规则`);
  }

  for (const task of payload.tasks as Task[]) {
    if (!TASK_STATUSES.includes(task.status)) {
      errors.push(`任务 ${task.id} 的状态无效：${String(task.status)}`);
    }
    const priority = task.priority as TaskPriority;
    if (![1, 2, 3, 4].includes(priority)) {
      errors.push(`任务 ${task.id} 的优先级无效`);
    }
    if (!isYmd(task.due_date) || !isYmd(task.my_day_date)) {
      errors.push(`任务 ${task.id} 的日期不合法`);
    }
    for (const value of [task.sort_order, task.actual_minutes, task.goal_contribution, task.flexible]) {
      if (typeof value === "number" && !Number.isFinite(value)) {
        errors.push(`任务 ${task.id} 含有非有限数值`);
      }
    }
    if (task.parent_id && !taskIds.has(task.parent_id)) {
      warnings.push(`任务 ${task.id} 的父任务不存在`);
    }
    if (task.project_id && payload.projects && !projectIds.has(task.project_id)) {
      warnings.push(`任务 ${task.id} 引用了不存在的项目`);
    }
    if (task.goal_id && payload.goals && !goalIds.has(task.goal_id)) {
      warnings.push(`任务 ${task.id} 引用了不存在的成长目标`);
    }
    if (task.generated_from_id && !taskIds.has(task.generated_from_id)) {
      warnings.push(`任务 ${task.id} 的重复来源不存在`);
    }
    if (task.blocked_by_id && !taskIds.has(task.blocked_by_id)) {
      warnings.push(`任务 ${task.id} 的前置任务不存在`);
    }
  }

  for (const link of payload.taskTags ?? []) {
    if (!taskIds.has(link.task_id) || !tagIds.has(link.tag_id)) {
      warnings.push("存在无效的任务-标签关联，恢复时将跳过");
    }
  }

  for (const attachment of payload.attachments ?? []) {
    if (!taskIds.has(attachment.task_id)) {
      warnings.push(`附件 ${attachment.id} 引用了不存在的任务`);
    }
    const path = attachment.path ?? "";
    if (path.includes("\0") || path.includes("..")) {
      errors.push(`附件 ${attachment.id} 的路径不合法`);
    }
  }

  return { errors, warnings: [...new Set(warnings)] };
}

export function sanitizeBackupPayload(payload: BackupPayload): BackupPayload {
  const taskIds = new Set(payload.tasks.map((item) => item.id));
  const tagIds = new Set(payload.tags.map((item) => item.id));
  const projectIds = new Set((payload.projects ?? []).map((item) => item.id));
  const goalIds = new Set((payload.goals ?? []).map((item) => item.id));
  const habitIds = new Set((payload.habits ?? []).map((item) => item.id));
  const hasProjects = backupPayloadHas(payload, "projects");
  const hasGoals = backupPayloadHas(payload, "goals");

  return {
    ...payload,
    settings: sanitizePortableSettings(payload.settings),
    tasks: payload.tasks.map((task) => ({
      ...task,
      parent_id: task.parent_id && taskIds.has(task.parent_id) ? task.parent_id : null,
      generated_from_id:
        task.generated_from_id && taskIds.has(task.generated_from_id)
          ? task.generated_from_id
          : null,
      blocked_by_id:
        task.blocked_by_id && taskIds.has(task.blocked_by_id)
          ? task.blocked_by_id
          : null,
      project_id:
        task.project_id && (!hasProjects || projectIds.has(task.project_id))
          ? task.project_id
          : null,
      goal_id:
        task.goal_id && (!hasGoals || goalIds.has(task.goal_id)) ? task.goal_id : null,
    })),
    taskTags: (payload.taskTags ?? []).filter(
      (link) => taskIds.has(link.task_id) && tagIds.has(link.tag_id),
    ),
    attachments: (payload.attachments ?? []).filter((item) => taskIds.has(item.task_id)),
    habitChecks: (payload.habitChecks ?? []).filter((item) => habitIds.has(item.habit_id)),
    habitExceptions: payload.habitExceptions?.filter((item) => habitIds.has(item.habit_id)),
    notifications: payload.notifications?.filter(
      (item) => !item.task_id || taskIds.has(item.task_id),
    ),
    taskEvents: payload.taskEvents?.filter((item) => taskIds.has(item.task_id)),
    focusSessions: payload.focusSessions?.filter(
      (item) => !item.task_id || taskIds.has(item.task_id),
    ),
    timers: payload.timers?.filter((item) => !item.task_id || taskIds.has(item.task_id)),
    goalEntries: payload.goalEntries?.filter((item) => {
      if (hasGoals && !goalIds.has(item.goal_id)) return false;
      if (item.source_type === "task" && item.source_id && !taskIds.has(item.source_id)) {
        return false;
      }
      return true;
    }),
    milestones: payload.milestones?.filter(
      (item) => !hasProjects || projectIds.has(item.project_id),
    ),
    goalMilestones: payload.goalMilestones?.filter(
      (item) => !hasGoals || goalIds.has(item.goal_id),
    ),
    achievements: payload.achievements?.filter(
      (item) => !item.goal_id || !hasGoals || goalIds.has(item.goal_id),
    ),
  };
}

/** Build a human-readable restore summary, including data that would be preserved. */
export function summarizeBackupRestore(payload: BackupPayload): string {
  const has = (key: keyof BackupPayload) => backupPayloadHas(payload, key);
  const lines = [
    `备份时间：${new Date(payload.exportedAt).toLocaleString()}`,
    `任务：${payload.tasks.length} 项`,
    `标签：${payload.tags.length} 个`,
    `习惯：${payload.habits?.length ?? 0} 个`,
  ];
  if (has("goals")) lines.push(`成长目标：${payload.goals?.length ?? 0} 个`);
  if (has("knowledgeNotebooks")) lines.push(`思序资料库：${payload.knowledgeNotebooks?.length ?? 0} 个笔记本 · ${payload.knowledgeAssets?.length ?? 0} 个附件 · ${payload.knowledgeLinks?.length ?? 0} 条关联`);
  if (has("mindMaps")) lines.push(`思维导图：${payload.mindMaps?.length ?? 0} 张`);
  if (has("flowcharts")) lines.push(`流程图：${payload.flowcharts?.length ?? 0} 张`);
  if (has("dailyReflections") || has("inspirations") || has("futureLetters") || has("anniversaries")) {
    lines.push(
      `拾光：回望 ${payload.dailyReflections?.length ?? 0} · 拾念 ${payload.inspirations?.length ?? 0} · 未来信 ${payload.futureLetters?.length ?? 0} · 纪念日 ${payload.anniversaries?.length ?? 0}`,
    );
  }
  const keep: string[] = [];
  if (!has("goals") && !has("goalEntries") && !has("achievements")) {
    keep.push("成长目标");
  }
  if (
    !has("dailyReflections") &&
    !has("inspirations") &&
    !has("futureLetters") &&
    !has("anniversaries")
  ) {
    keep.push("拾光记录");
  }
  if (!has("timers")) keep.push("循环提醒");
  if (!has("mindMaps")) keep.push("思维导图");
  if (!has("flowcharts")) keep.push("流程图");
  if (keep.length) {
    lines.push("", `以下数据备份中未包含，将保留当前内容：${keep.join("、")}`);
  }
  if (backupHasLegacyKarma(payload)) {
    lines.push("", "说明：此备份含已下线的游戏化积分（Karma）数据，恢复时不会还原，并会清除本机残留积分记录。");
  }
  const report = inspectBackupPayload(payload);
  if (report.warnings.length) {
    lines.push("", "引用完整性：", ...report.warnings.slice(0, 8).map((item) => `· ${item}`));
    if (report.warnings.length > 8) {
      lines.push(`· 另有 ${report.warnings.length - 8} 条警告`);
    }
  }
  lines.push("", "恢复会覆盖其余当前数据，是否继续？");
  return lines.join("\n");
}
