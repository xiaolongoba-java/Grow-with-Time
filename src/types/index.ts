export type TaskStatus =
  | "draft"
  | "pending"
  | "in_progress"
  | "waiting"
  | "blocked"
  | "completed"
  | "cancelled";
export type TaskPriority = 1 | 2 | 3 | 4;
export type ThemeMode = "light" | "dawn" | "glass" | "dark" | "system";
export type ViewMode = "list" | "board" | "calendar";
/** Grouping dimension for the board view; persisted per user. */
export type BoardGroupBy = "status" | "priority" | "project" | "energy" | "tag";
export type DateScope = "day" | "week" | "month";
export type TaskStatusFilter = "all" | "active" | "completed";

export type NavId =
  | "today"
  | "myday"
  | "inbox"
  | "week"
  | "completed"
  | "all"
  | "board"
  | "calendar"
  | "tags"
  | "habits"
  | "reminders"
  | "review"
  | "growth"
  | "daily-reflection"
  | "moment-timeline"
  | "inspirations"
  | "future-letters"
  | "anniversaries"
  | "notes"
  | "memos"
  | "mind-maps"
  | "flowcharts"
  | "trash"
  | "settings"
  | "projects"
  | "smart"
  | "toolbox"
  | "ledger"
  | "ledger-budget";

/** @deprecated use NavId */
export type ViewId = NavId;

export type RepeatFrequency = "daily" | "weekly" | "monthly" | "custom";

export interface RepeatRule {
  frequency: RepeatFrequency;
  interval: number;
  /** 0=Sun .. 6=Sat for weekly */
  weekdays?: number[];
  /** day of month 1-31, or -1 for last */
  monthDay?: number;
  /** e.g. last Friday of month */
  nthWeekday?: { n: -1 | 1 | 2 | 3 | 4; weekday: number };
}

export interface Task {
  id: string;
  title: string;
  description: string;
  notes: string;
  priority: TaskPriority;
  status: TaskStatus;
  due_date: string | null;
  due_time: string | null;
  /** Optional end time HH:mm; due_time is start */
  end_time: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  deleted_at: string | null;
  parent_id: string | null;
  repeat_rule: string | null;
  remind_minutes: number | null;
  reminder_minutes: number[];
  estimated_minutes: number | null;
  /** A single planned work block; independent from the deadline. */
  plan_date: string | null;
  plan_start: string | null;
  plan_end: string | null;
  project_id: string | null;
  my_day_date: string | null;
  blocked_by_id: string | null;
  completion_criteria: string;
  energy_level: "low" | "medium" | "high";
  flexible: number;
  schedule_locked: number;
  actual_minutes: number;
  goal_id: string | null;
  goal_contribution: number;
  /** Repeat occurrence spawned when completing another task. */
  generated_from_id: string | null;
}

export interface Tag {
  id: string;
  name: string;
  color: string;
  created_at: string;
}

export interface Attachment {
  id: string;
  task_id: string;
  kind: "file" | "url" | "image";
  name: string;
  path: string;
  created_at: string;
}

export interface SmartList {
  id: string;
  name: string;
  filter_json: string;
  created_at: string;
}

export interface FilterState {
  keyword: string;
  dateFrom: string | null;
  dateTo: string | null;
  priorities: TaskPriority[];
  tagIds: string[];
}

export interface Habit {
  id: string;
  title: string;
  target_per_week: number;
  created_at: string;
  goal_id: string | null;
  goal_contribution: number;
  reminder_time: string | null;
}

export interface HabitException {
  id: string;
  habit_id: string;
  exception_date: string;
  kind: "excused";
  created_at: string;
}

export interface HabitCheck {
  id: string;
  habit_id: string;
  check_date: string;
}

export interface Memo {
  id: string;
  kind: "note" | "memo";
  title: string;
  content: string;
  pinned: number;
  archived: number;
  format: "markdown" | "richtext";
  created_at: string;
  updated_at: string;
}

export type KnowledgeKind = "memo" | "mind-map" | "flowchart";
export type KnowledgeTargetKind = KnowledgeKind | "task" | "project";
export type SearchTarget = { kind: KnowledgeKind | "inspiration" | "project"; id: string; nodeId?: string };
export interface KnowledgeNotebook { id: string; name: string; created_at: string }
export interface KnowledgeMetadata { owner_kind: KnowledgeKind; owner_id: string; notebook_id: string | null; tags_json: string }
export interface KnowledgeAsset { id: string; owner_kind: KnowledgeKind; owner_id: string; name: string; mime: string; size: number; data_url: string; created_at: string }
export interface KnowledgeLink { id: string; source_kind: KnowledgeTargetKind; source_id: string; target_kind: KnowledgeTargetKind; target_id: string; created_at: string }

export type DiagramTheme = "sky" | "forest" | "ink" | "apricot" | "lilac" | "rose" | "ocean" | "midnight";
export type MindStyle = "card" | "branch" | "pill" | "outline";
export interface MindNode {
  id: string;
  text: string;
  children: MindNode[];
  collapsed?: boolean;
  color?: string;
  layout?: "right" | "balanced" | "left" | "down";
  theme?: DiagramTheme;
  style?: MindStyle;
  density?: "compact" | "comfortable" | "roomy";
  branchLine?: "curve" | "orthogonal" | "straight";
  colorMode?: "branch" | "single";
}

export interface MindMap {
  id: string;
  title: string;
  root_json: string;
  pinned: number;
  created_at: string;
  updated_at: string;
}

export type FlowNodeKind = "start" | "process" | "decision" | "end";
export interface FlowNode { id: string; kind: FlowNodeKind; label: string; x: number; y: number; color?: string }
export interface FlowEdge { id: string; from: string; to: string; label?: string; route?: "curve" | "orthogonal" | "straight"; direction?: "auto" | "vertical" | "horizontal" }
export interface FlowGraph { nodes: FlowNode[]; edges: FlowEdge[]; theme?: DiagramTheme }
export interface Flowchart { id: string; title: string; graph_json: string; created_at: string; updated_at: string }

export type TimerKind = "interval" | "task";

export interface Timer {
  id: string;
  kind: TimerKind;
  title: string;
  interval_sec: number;
  remaining_sec: number;
  running: number;
  enabled: number;
  task_id: string | null;
  ends_at: string | null;
  last_fired_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TimerDraft {
  kind: TimerKind;
  title: string;
  interval_sec: number;
  task_id?: string | null;
  /** If true, start running immediately. */
  start?: boolean;
}

export interface TaskDraft {
  title: string;
  description?: string;
  notes?: string;
  priority?: TaskPriority;
  due_date?: string | null;
  due_time?: string | null;
  end_time?: string | null;
  parent_id?: string | null;
  repeat_rule?: string | null;
  remind_minutes?: number | null;
  reminder_minutes?: number[];
  estimated_minutes?: number | null;
  plan_date?: string | null;
  plan_start?: string | null;
  plan_end?: string | null;
  project_id?: string | null;
  my_day_date?: string | null;
  relative_due_days?: number;
  subtasks?: TaskDraft[];
  blocked_by_id?: string | null;
  completion_criteria?: string;
  energy_level?: Task["energy_level"];
  flexible?: number;
  schedule_locked?: number;
  goal_id?: string | null;
  goal_contribution?: number;
  tagIds?: string[];
  generated_from_id?: string | null;
}

export interface TaskUpdate {
  title?: string;
  description?: string;
  notes?: string;
  priority?: TaskPriority;
  status?: TaskStatus;
  due_date?: string | null;
  due_time?: string | null;
  end_time?: string | null;
  parent_id?: string | null;
  repeat_rule?: string | null;
  remind_minutes?: number | null;
  reminder_minutes?: number[];
  estimated_minutes?: number | null;
  plan_date?: string | null;
  plan_start?: string | null;
  plan_end?: string | null;
  project_id?: string | null;
  my_day_date?: string | null;
  blocked_by_id?: string | null;
  completion_criteria?: string;
  energy_level?: Task["energy_level"];
  flexible?: number;
  schedule_locked?: number;
  actual_minutes?: number;
  goal_id?: string | null;
  goal_contribution?: number;
  sort_order?: number;
}

export interface AiSettings {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export type DesktopWidgetMode = "dashboard" | "classic";
export type DesktopWidgetLayer = "bottom" | "top";

export interface AppSettings {
  theme: ThemeMode;
  notifyAhead: number;
  autostart: boolean;
  privacyMode: boolean;
  autoBackup: boolean;
  /** ISO timestamp of last successful auto-backup, if any */
  autoBackupLastOk: string | null;
  /** Last auto-backup failure message */
  autoBackupLastError: string | null;
  /** Consecutive auto-backup failures */
  autoBackupFailStreak: number;
  desktopWidgetMode: DesktopWidgetMode;
  /** Desktop widgets sit under other apps by default. */
  desktopWidgetLayer: DesktopWidgetLayer;
  ai: AiSettings;
  onboardingComplete: boolean;
  focusWorkMinutes: number;
  focusShortBreakMinutes: number;
  focusLongBreakMinutes: number;
  focusCyclesBeforeLongBreak: number;
  focusAutoStartNext: boolean;
  /** Auto-pause a running focus session after the machine stays idle. */
  focusIdlePause: boolean;
  /** Minutes without keyboard/mouse input before the session pauses. */
  focusIdleMinutes: number;
  boardGroupBy: BoardGroupBy;
}

export interface Project {
  id: string;
  name: string;
  color: string;
  due_date: string | null;
  archived: number;
  created_at: string;
  updated_at: string;
  goal: string;
  success_criteria: string;
}

export interface TaskEvent {
  id: string;
  task_id: string;
  event_type: string;
  before_json: string | null;
  after_json: string | null;
  note: string;
  created_at: string;
}

export interface FocusSession {
  id: string;
  task_id: string | null;
  started_at: string;
  ended_at: string | null;
  duration_sec: number;
  interruption_reason: string | null;
  mode: "pomodoro" | "flowtime";
  note: string;
  created_at: string;
}

export interface DaySnapshot {
  id: string;
  plan_date: string;
  morning_json: string;
  evening_json: string | null;
  planned_minutes: number;
  completed_minutes: number;
  reflection: string;
  created_at: string;
  updated_at: string;
}

export interface DailyReflection {
  id: string;
  reflection_date: string;
  harvest: string;
  highlight: string;
  mood: string;
  tomorrow_note: string;
  auto_summary: string;
  created_at: string;
  updated_at: string;
}

export interface InspirationCollection {
  id: string;
  name: string;
  last_used_at: string;
  created_at: string;
  updated_at: string;
}

export interface Inspiration {
  id: string;
  content: string;
  tags_json: string;
  destination: "inbox" | "task" | "memo" | "reflection";
  status: "inbox" | "processed" | "archived";
  collection_id: string | null;
  source_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface FutureLetter {
  id: string;
  title: string;
  content: string;
  deliver_at: string;
  status: "waiting" | "delivered" | "opened" | "archived";
  delivered_at: string | null;
  opened_at: string | null;
  created_at: string;
  updated_at: string;
}

/** 纪念日：记录原日期，可按年循环倒数。 */
export interface Anniversary {
  id: string;
  title: string;
  /** YYYY-MM-DD 锚定公历日（农历条目也存对应公历） */
  event_date: string;
  /** solar=公历循环，lunar=农历同日循环 */
  calendar: "solar" | "lunar";
  /** 农历月 1–12；公历时为 null */
  lunar_month: number | null;
  /** 农历日 1–30；公历时为 null */
  lunar_day: number | null;
  /** 1=闰月 */
  lunar_leap: number;
  /** 1=每年循环，0=仅该日一次 */
  recur_yearly: number;
  note: string;
  created_at: string;
  updated_at: string;
}

export interface Milestone {
  id: string;
  project_id: string;
  title: string;
  due_date: string | null;
  completed: number;
  created_at: string;
}

export type GoalType =
  | "quantity"
  | "change"
  | "frequency"
  | "time"
  | "project"
  | "custom";
export type GoalStatus =
  | "active"
  | "paused"
  | "completed"
  | "abandoned"
  | "archived";

export interface Goal {
  id: string;
  title: string;
  description: string;
  icon: string;
  color: string;
  goal_type: GoalType;
  start_date: string;
  target_date: string | null;
  start_value: number;
  target_value: number;
  current_value: number;
  unit: string;
  status: GoalStatus;
  motivation: string;
  project_id: string | null;
  weekly_target: number;
  manual_completion: number;
  created_at: string;
  updated_at: string;
}

export interface GoalEntry {
  id: string;
  goal_id: string;
  entry_date: string;
  value: number;
  source_type: "manual" | "task" | "habit" | "focus" | "milestone";
  source_id: string | null;
  note: string;
  created_at: string;
}

export interface GoalMilestone {
  id: string;
  goal_id: string;
  title: string;
  target_value: number;
  target_date: string | null;
  completed_at: string | null;
  sort_order: number;
  created_at: string;
}

export interface Achievement {
  id: string;
  goal_id: string | null;
  title: string;
  description: string;
  achieved_at: string;
  image_path: string | null;
  source_type: "manual" | "milestone" | "goal";
  source_id: string | null;
  pinned: number;
  created_at: string;
}

export interface TaskTemplate {
  id: string;
  name: string;
  task_json: string;
  created_at: string;
  updated_at: string;
}

export interface AppNotification {
  id: string;
  task_id: string | null;
  kind: "reminder" | "missed" | "system";
  title: string;
  body: string;
  scheduled_at: string | null;
  status: "pending" | "delivered" | "read" | "dismissed";
  snoozed_until: string | null;
  created_at: string;
}

export interface BackupPayload {
  version: 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13;
  exportedAt: string;
  tasks: Task[];
  tags: Tag[];
  taskTags: { task_id: string; tag_id: string }[];
  attachments: Attachment[];
  smartLists: SmartList[];
  habits: Habit[];
  habitChecks: HabitCheck[];
  habitExceptions?: HabitException[];
  memos?: Memo[];
  mindMaps?: MindMap[];
  flowcharts?: Flowchart[];
  knowledgeNotebooks?: KnowledgeNotebook[];
  knowledgeMetadata?: KnowledgeMetadata[];
  knowledgeAssets?: KnowledgeAsset[];
  knowledgeLinks?: KnowledgeLink[];
  projects?: Project[];
  taskTemplates?: TaskTemplate[];
  notifications?: AppNotification[];
  taskEvents?: TaskEvent[];
  focusSessions?: FocusSession[];
  daySnapshots?: DaySnapshot[];
  milestones?: Milestone[];
  goals?: Goal[];
  goalEntries?: GoalEntry[];
  goalMilestones?: GoalMilestone[];
  achievements?: Achievement[];
  timers?: Timer[];
  dailyReflections?: DailyReflection[];
  inspirations?: Inspiration[];
  inspirationCollections?: InspirationCollection[];
  futureLetters?: FutureLetter[];
  anniversaries?: Anniversary[];
  ledgerCategories?: Record<string, unknown>[];
  ledgerAccounts?: Record<string, unknown>[];
  ledgerTransactions?: Record<string, unknown>[];
  ledgerBudgets?: Record<string, unknown>[];
  ledgerTags?: Record<string, unknown>[];
  ledgerTransactionTags?: Record<string, unknown>[];
  ledgerRecurring?: Record<string, unknown>[];
  ledgerRecurringOccurrences?: Record<string, unknown>[];
  settings: Record<string, string>;
}
