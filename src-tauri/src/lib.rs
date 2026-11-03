mod os_reminders;
mod database_transaction;
mod credentials;
mod idle;
mod desktop_organize;
mod wallpaper;

use desktop_organize::{
    apply_desktop_organize, desktop_shortcut_icon, list_desktop_shortcuts,
    open_desktop_item, preview_desktop_organize, scan_desktop, undo_desktop_organize,
};
use wallpaper::{
    apply_wallpaper, get_wallpaper_library, import_wallpapers, remove_wallpaper,
    start_wallpaper_scheduler, update_wallpaper_settings,
};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, Position, WindowEvent};
use tauri::webview::Color;
#[cfg(target_os = "macos")]
use tauri::window::{Effect, EffectState, EffectsBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::menu::{Menu, MenuItem};
use tauri_plugin_notification::NotificationExt;
use serde::{Deserialize, Serialize};
use sqlx::{Connection, SqliteConnection};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Condvar, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const DB_URL: &str = "sqlite:app.db";
const DATABASE_BACKUP_DIR: &str = "database-backups";
const PENDING_RESTORE_FILE: &str = "pending-database-restore";

/// Only a database created on this launch receives new install defaults.
struct FreshDatabase(bool);

fn apply_fresh_privacy_default(app: &AppHandle) -> Result<(), String> {
    let database = app.path().app_data_dir().map_err(|error| error.to_string())?.join("app.db");
    let options = sqlx::sqlite::SqliteConnectOptions::new()
        .filename(database)
        .create_if_missing(false)
        .busy_timeout(Duration::from_secs(10));
    tauri::async_runtime::block_on(async {
        let mut connection = SqliteConnection::connect_with(&options).await?;
        sqlx::query("UPDATE settings SET value='false' WHERE key='privacy_mode'")
            .execute(&mut connection).await?;
        Ok::<(), sqlx::Error>(())
    }).map_err(|error| error.to_string())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DatabaseBatchStatement {
    sql: String,
    params: Vec<serde_json::Value>,
}

#[tauri::command]
async fn execute_database_batch(
    app: AppHandle,
    statements: Vec<DatabaseBatchStatement>,
) -> Result<(), String> {
    let database = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("app.db");
    let options = sqlx::sqlite::SqliteConnectOptions::new()
        .filename(database)
        .create_if_missing(false)
        .foreign_keys(true)
        .busy_timeout(Duration::from_secs(10));
    let mut connection = SqliteConnection::connect_with(&options)
        .await
        .map_err(|error| error.to_string())?;
    let mut transaction = connection.begin().await.map_err(|error| error.to_string())?;
    for statement in statements {
        let mut query = sqlx::query(&statement.sql);
        for value in statement.params {
            query = match value {
                serde_json::Value::Null => query.bind(Option::<String>::None),
                serde_json::Value::Bool(value) => query.bind(if value { 1_i64 } else { 0_i64 }),
                serde_json::Value::Number(value) => {
                    if let Some(integer) = value.as_i64() {
                        query.bind(integer)
                    } else if let Some(unsigned) = value.as_u64() {
                        let integer = i64::try_from(unsigned)
                            .map_err(|_| "数据库参数超出整数范围".to_string())?;
                        query.bind(integer)
                    } else if let Some(float) = value.as_f64() {
                        query.bind(float)
                    } else {
                        return Err("数据库数值参数无效".into());
                    }
                }
                serde_json::Value::String(value) => query.bind(value),
                _ => return Err("数据库批处理不接受对象或数组参数".into()),
            };
        }
        query
            .execute(&mut *transaction)
            .await
            .map_err(|error| error.to_string())?;
    }
    transaction.commit().await.map_err(|error| error.to_string())
}

fn copy_database_files(source_dir: &Path, target_dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(target_dir)?;
    for name in ["app.db", "app.db-wal", "app.db-shm"] {
        let source = source_dir.join(name);
        if source.exists() {
            std::fs::copy(source, target_dir.join(name))?;
        }
    }
    Ok(())
}

fn snapshot_id(prefix: &str) -> String {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    format!("{prefix}-{stamp}-{}", std::process::id())
}

fn create_database_snapshot(app_data_dir: &Path, prefix: &str) -> std::io::Result<String> {
    if !app_data_dir.join("app.db").exists() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            "database file does not exist",
        ));
    }
    let root = app_data_dir.join(DATABASE_BACKUP_DIR);
    std::fs::create_dir_all(&root)?;
    let id = snapshot_id(prefix);
    let partial = root.join(format!(".{id}.partial"));
    let target = root.join(&id);
    if partial.exists() {
        std::fs::remove_dir_all(&partial)?;
    }
    copy_database_files(app_data_dir, &partial)?;
    std::fs::rename(&partial, &target)?;
    Ok(id)
}

fn prune_startup_database_backups(app_data_dir: &Path, keep: usize) -> std::io::Result<()> {
    let root = app_data_dir.join(DATABASE_BACKUP_DIR);
    if !root.exists() {
        return Ok(());
    }
    let mut snapshots = std::fs::read_dir(&root)?
        .filter_map(Result::ok)
        .filter(|entry| {
            entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false)
                && entry.file_name().to_string_lossy().starts_with("startup-")
        })
        .collect::<Vec<_>>();
    snapshots.sort_by_key(|entry| {
        std::cmp::Reverse(
            entry.metadata().and_then(|item| item.modified()).unwrap_or(SystemTime::UNIX_EPOCH),
        )
    });
    for old in snapshots.into_iter().skip(keep) {
        let _ = std::fs::remove_dir_all(old.path());
    }
    Ok(())
}

fn create_startup_database_backup(app_data_dir: &Path) -> std::io::Result<()> {
    if !app_data_dir.join("app.db").exists() {
        return Ok(());
    }
    create_database_snapshot(app_data_dir, "startup")?;
    prune_startup_database_backups(app_data_dir, 10)
}

#[tauri::command]
async fn create_database_backup(app: AppHandle) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|error| error.to_string())?;
    if !dir.join("app.db").exists() {
        return Err("数据库文件不存在".into());
    }
    let root = dir.join(DATABASE_BACKUP_DIR);
    std::fs::create_dir_all(&root).map_err(|error| error.to_string())?;
    let id = snapshot_id("manual");
    let partial = root.join(format!(".{id}.partial"));
    let target = root.join(&id);
    if partial.exists() {
        std::fs::remove_dir_all(&partial).map_err(|error| error.to_string())?;
    }
    std::fs::create_dir_all(&partial).map_err(|error| error.to_string())?;
    let options = sqlx::sqlite::SqliteConnectOptions::new()
        .filename(dir.join("app.db"))
        .create_if_missing(false)
        .foreign_keys(true)
        .busy_timeout(Duration::from_secs(10));
    let mut connection = SqliteConnection::connect_with(&options)
        .await
        .map_err(|error| error.to_string())?;
    let snapshot = partial.join("app.db");
    sqlx::query("VACUUM INTO ?")
        .bind(snapshot.to_string_lossy().to_string())
        .execute(&mut connection)
        .await
        .map_err(|error| {
            let _ = std::fs::remove_dir_all(&partial);
            error.to_string()
        })?;
    drop(connection);
    std::fs::rename(&partial, &target).map_err(|error| error.to_string())?;
    Ok(id)
}

fn apply_pending_database_restore(app_data_dir: &Path) -> std::io::Result<()> {
    let marker = app_data_dir.join(PENDING_RESTORE_FILE);
    if !marker.exists() {
        return Ok(());
    }
    let source = PathBuf::from(std::fs::read_to_string(&marker)?.trim());
    let backup_root = app_data_dir.join(DATABASE_BACKUP_DIR).canonicalize()?;
    let source = source.canonicalize()?;
    if !source.starts_with(&backup_root) || !source.join("app.db").exists() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "invalid database restore source",
        ));
    }
    let staging = app_data_dir.join(format!(".restore-staging-{}", std::process::id()));
    if staging.exists() {
        std::fs::remove_dir_all(&staging)?;
    }
    copy_database_files(&source, &staging)?;
    create_database_snapshot(app_data_dir, "recovery")?;
    for name in ["app.db", "app.db-wal", "app.db-shm"] {
        let target = app_data_dir.join(name);
        if target.exists() {
            std::fs::remove_file(&target)?;
        }
        let backup_file = staging.join(name);
        if backup_file.exists() {
            std::fs::copy(backup_file, target)?;
        }
    }
    std::fs::remove_dir_all(staging)?;
    std::fs::remove_file(marker)?;
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DatabaseBackupInfo {
    id: String,
    size: u64,
    created_at: u64,
}

#[tauri::command]
fn database_health(app: AppHandle) -> Result<serde_json::Value, String> {
    let dir = app.path().app_data_dir().map_err(|error| error.to_string())?;
    let database = dir.join("app.db");
    let probe = dir.join(".write-probe");
    std::fs::write(&probe, b"ok").map_err(|error| error.to_string())?;
    let _ = std::fs::remove_file(probe);
    Ok(serde_json::json!({
        "healthy": database.exists(),
        "databaseExists": database.exists(),
        "databaseSize": database.metadata().map(|item| item.len()).unwrap_or(0),
        "dataDirectory": dir.to_string_lossy(),
        "writable": true
    }))
}

#[tauri::command]
fn list_database_backups(app: AppHandle) -> Result<Vec<DatabaseBackupInfo>, String> {
    let root = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join(DATABASE_BACKUP_DIR);
    if !root.exists() {
        return Ok(Vec::new());
    }
    let mut backups = std::fs::read_dir(root)
        .map_err(|error| error.to_string())?
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let id = entry.file_name().to_string_lossy().to_string();
            let database = entry.path().join("app.db");
            let size = database.metadata().ok()?.len();
            let raw_stamp: u64 = id.split('-').nth(1)?.parse().ok()?;
            let created_at = if raw_stamp > 10_000_000_000 { raw_stamp / 1000 } else { raw_stamp };
            Some(DatabaseBackupInfo { id, size, created_at })
        })
        .collect::<Vec<_>>();
    backups.sort_by_key(|item| std::cmp::Reverse(item.created_at));
    Ok(backups)
}

#[tauri::command]
fn schedule_database_restore(app: AppHandle, backup_id: String) -> Result<(), String> {
    if !backup_id.chars().all(|value| value.is_ascii_alphanumeric() || value == '-')
        || !["startup-", "manual-", "recovery-"].iter().any(|prefix| backup_id.starts_with(prefix))
    {
        return Err("无效的备份编号".into());
    }
    let dir = app.path().app_data_dir().map_err(|error| error.to_string())?;
    let backup = dir.join(DATABASE_BACKUP_DIR).join(&backup_id);
    if !backup.join("app.db").exists() {
        return Err("备份文件不存在".into());
    }
    std::fs::write(dir.join(PENDING_RESTORE_FILE), backup.to_string_lossy().as_bytes())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn cancel_database_restore(app: AppHandle) -> Result<(), String> {
    let marker = app.path().app_data_dir().map_err(|error| error.to_string())?.join(PENDING_RESTORE_FILE);
    if marker.exists() {
        std::fs::remove_file(marker).map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn open_data_directory(app: AppHandle) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|error| error.to_string())?;
    #[cfg(target_os = "windows")]
    std::process::Command::new("explorer")
        .arg(dir)
        .spawn()
        .map_err(|error| error.to_string())?;
    #[cfg(target_os = "macos")]
    std::process::Command::new("open")
        .arg(dir)
        .spawn()
        .map_err(|error| error.to_string())?;
    #[cfg(target_os = "linux")]
    std::process::Command::new("xdg-open")
        .arg(dir)
        .spawn()
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
fn restart_app(app: AppHandle) {
    app.restart();
}

fn show_startup_error(message: &str) {
    eprintln!("{message}");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let script = "Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show($env:GWT_STARTUP_ERROR, 'Grow with Time 启动失败', 'OK', 'Error') | Out-Null";
        let mut command = std::process::Command::new("powershell");
        command.creation_flags(0x0800_0000);
        let _ = command
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .env("GWT_STARTUP_ERROR", message)
            .spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let script =
            "display dialog (system attribute \"GWT_STARTUP_ERROR\") with title \"Grow with Time 启动失败\" buttons {\"好\"} default button \"好\" with icon stop";
        let _ = std::process::Command::new("osascript")
            .args(["-e", script])
            .env("GWT_STARTUP_ERROR", message)
            .spawn();
    }
    #[cfg(target_os = "linux")]
    {
        let _ = std::process::Command::new("zenity")
            .args(["--error", "--title=Grow with Time 启动失败", "--text", message])
            .spawn();
    }
}

fn migrations() -> Vec<tauri_plugin_sql::Migration> {
    use tauri_plugin_sql::{Migration, MigrationKind};

    vec![
        Migration {
            version: 1,
            description: "create_tasks_and_settings",
            sql: r#"
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  priority INTEGER NOT NULL DEFAULT 3,
  status TEXT NOT NULL DEFAULT 'pending',
  due_date TEXT,
  due_time TEXT,
  sort_order REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT OR IGNORE INTO settings (key, value) VALUES ('theme', 'system');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "full_prd_schema",
            sql: r#"
ALTER TABLE tasks ADD COLUMN parent_id TEXT;
ALTER TABLE tasks ADD COLUMN repeat_rule TEXT;
ALTER TABLE tasks ADD COLUMN remind_minutes INTEGER;

CREATE TABLE IF NOT EXISTS tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL DEFAULT '#5B8FF9',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS task_tags (
  task_id TEXT NOT NULL,
  tag_id TEXT NOT NULL,
  PRIMARY KEY (task_id, tag_id)
);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'file',
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS smart_lists (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  filter_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS habits (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  target_per_week INTEGER NOT NULL DEFAULT 3,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS habit_checks (
  id TEXT PRIMARY KEY,
  habit_id TEXT NOT NULL,
  check_date TEXT NOT NULL,
  UNIQUE(habit_id, check_date)
);

INSERT OR IGNORE INTO settings (key, value) VALUES ('notify_ahead', '30');
INSERT OR IGNORE INTO settings (key, value) VALUES ('autostart', 'false');
INSERT OR IGNORE INTO settings (key, value) VALUES ('privacy_mode', 'true');
INSERT OR IGNORE INTO settings (key, value) VALUES ('ai_base_url', 'https://api.openai.com/v1');
INSERT OR IGNORE INTO settings (key, value) VALUES ('ai_api_key', '');
INSERT OR IGNORE INTO settings (key, value) VALUES ('ai_model', 'gpt-4o-mini');
INSERT OR IGNORE INTO settings (key, value) VALUES ('karma', '0');
INSERT OR IGNORE INTO settings (key, value) VALUES ('streak', '0');
INSERT OR IGNORE INTO settings (key, value) VALUES ('last_complete_date', '');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "memos_and_float",
            sql: r#"
CREATE TABLE IF NOT EXISTS memos (
  id TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO settings (key, value) VALUES ('float_visible', 'true');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "task_end_time",
            sql: r#"
ALTER TABLE tasks ADD COLUMN end_time TEXT;
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "memo_title",
            sql: r#"
ALTER TABLE memos ADD COLUMN title TEXT NOT NULL DEFAULT '';
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "timers_reminders",
            sql: r#"
CREATE TABLE IF NOT EXISTS timers (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  interval_sec INTEGER NOT NULL,
  remaining_sec INTEGER NOT NULL,
  running INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  task_id TEXT,
  ends_at TEXT,
  last_fired_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 7,
            description: "planning_projects_templates_notifications",
            sql: r#"
ALTER TABLE tasks ADD COLUMN project_id TEXT;
ALTER TABLE tasks ADD COLUMN my_day_date TEXT;

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#7D9BE8',
  due_date TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS task_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  task_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_notifications (
  id TEXT PRIMARY KEY,
  task_id TEXT,
  kind TEXT NOT NULL DEFAULT 'reminder',
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  scheduled_at TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  snoozed_until TEXT,
  created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO settings (key, value) VALUES ('auto_backup', 'true');
INSERT OR IGNORE INTO settings (key, value) VALUES ('onboarding_complete', 'false');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 8,
            description: "execution_history_and_deep_planning",
            sql: r#"
ALTER TABLE tasks ADD COLUMN blocked_by_id TEXT;
ALTER TABLE tasks ADD COLUMN completion_criteria TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks ADD COLUMN energy_level TEXT NOT NULL DEFAULT 'medium';
ALTER TABLE tasks ADD COLUMN flexible INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tasks ADD COLUMN actual_minutes INTEGER NOT NULL DEFAULT 0;

ALTER TABLE projects ADD COLUMN goal TEXT NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN success_criteria TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS task_events (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_task_events_task
  ON task_events(task_id, created_at DESC);

CREATE TABLE IF NOT EXISTS focus_sessions (
  id TEXT PRIMARY KEY,
  task_id TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  interruption_reason TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_focus_sessions_task
  ON focus_sessions(task_id, started_at DESC);

CREATE TABLE IF NOT EXISTS day_snapshots (
  id TEXT PRIMARY KEY,
  plan_date TEXT NOT NULL UNIQUE,
  morning_json TEXT NOT NULL DEFAULT '[]',
  evening_json TEXT,
  planned_minutes INTEGER NOT NULL DEFAULT 0,
  completed_minutes INTEGER NOT NULL DEFAULT 0,
  reflection TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS milestones (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  title TEXT NOT NULL,
  due_date TEXT,
  completed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 9,
            description: "formalize_planning_schema",
            sql: r#"
CREATE INDEX IF NOT EXISTS idx_tasks_project_status
  ON tasks(project_id, status);
CREATE INDEX IF NOT EXISTS idx_tasks_due_status
  ON tasks(due_date, status);
INSERT OR REPLACE INTO settings (key, value)
  VALUES ('schema_contract', '9');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 10,
            description: "growth_goals_achievements",
            sql: r#"
ALTER TABLE tasks ADD COLUMN goal_id TEXT;
ALTER TABLE tasks ADD COLUMN goal_contribution REAL NOT NULL DEFAULT 1;
ALTER TABLE habits ADD COLUMN goal_id TEXT;
ALTER TABLE habits ADD COLUMN goal_contribution REAL NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT 'target',
  color TEXT NOT NULL DEFAULT '#2F6FED',
  goal_type TEXT NOT NULL DEFAULT 'quantity',
  start_date TEXT NOT NULL,
  target_date TEXT,
  start_value REAL NOT NULL DEFAULT 0,
  target_value REAL NOT NULL DEFAULT 1,
  current_value REAL NOT NULL DEFAULT 0,
  unit TEXT NOT NULL DEFAULT '次',
  status TEXT NOT NULL DEFAULT 'active',
  motivation TEXT NOT NULL DEFAULT '',
  project_id TEXT,
  weekly_target REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS goal_entries (
  id TEXT PRIMARY KEY,
  goal_id TEXT NOT NULL,
  entry_date TEXT NOT NULL,
  value REAL NOT NULL DEFAULT 1,
  source_type TEXT NOT NULL DEFAULT 'manual',
  source_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_goal_entries_source
  ON goal_entries(goal_id, source_type, source_id)
  WHERE source_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_goal_entries_date
  ON goal_entries(entry_date, goal_id);

CREATE TABLE IF NOT EXISTS goal_milestones (
  id TEXT PRIMARY KEY,
  goal_id TEXT NOT NULL,
  title TEXT NOT NULL,
  target_value REAL NOT NULL DEFAULT 0,
  target_date TEXT,
  completed_at TEXT,
  sort_order REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS achievements (
  id TEXT PRIMARY KEY,
  goal_id TEXT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  achieved_at TEXT NOT NULL,
  image_path TEXT,
  source_type TEXT NOT NULL DEFAULT 'manual',
  source_id TEXT,
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_achievements_source
  ON achievements(source_type, source_id)
  WHERE source_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tasks_goal_status
  ON tasks(goal_id, status);
INSERT OR REPLACE INTO settings (key, value)
  VALUES ('schema_contract', '10');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 11,
            description: "persistent_schedule_lock",
            sql: r#"
ALTER TABLE tasks ADD COLUMN schedule_locked INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_tasks_schedule_locked
  ON tasks(schedule_locked, due_date, status);
INSERT OR REPLACE INTO settings (key, value)
  VALUES ('schema_contract', '11');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 12,
            description: "canonical_task_planning_and_manual_goal_completion",
            sql: r#"
CREATE TABLE IF NOT EXISTS task_planning_metadata (
  task_id TEXT PRIMARY KEY,
  reminder_minutes_json TEXT NOT NULL DEFAULT '[]',
  estimated_minutes INTEGER
);
ALTER TABLE goals ADD COLUMN manual_completion INTEGER NOT NULL DEFAULT 0;
INSERT OR REPLACE INTO settings (key, value)
  VALUES ('schema_contract', '12');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 13,
            description: "moments_reflections_inspirations_and_future_letters",
            sql: r#"
CREATE TABLE IF NOT EXISTS daily_reflections (
  id TEXT PRIMARY KEY,
  reflection_date TEXT NOT NULL UNIQUE,
  harvest TEXT NOT NULL DEFAULT '',
  highlight TEXT NOT NULL DEFAULT '',
  mood TEXT NOT NULL DEFAULT '',
  tomorrow_note TEXT NOT NULL DEFAULT '',
  auto_summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS inspirations (
  id TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  destination TEXT NOT NULL DEFAULT 'inbox',
  status TEXT NOT NULL DEFAULT 'inbox',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inspirations_status_created
  ON inspirations(status, created_at DESC);
CREATE TABLE IF NOT EXISTS future_letters (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  deliver_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting',
  delivered_at TEXT,
  opened_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_future_letters_delivery
  ON future_letters(status, deliver_at);
INSERT OR REPLACE INTO settings (key, value)
  VALUES ('schema_contract', '13');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 14,
            description: "desktop_widget_mode_default",
            sql: r#"
INSERT OR IGNORE INTO settings (key, value) VALUES ('desktop_widget_mode', 'dashboard');
INSERT OR REPLACE INTO settings (key, value)
  VALUES ('schema_contract', '14');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 15,
            description: "anniversaries",
            sql: r#"
CREATE TABLE IF NOT EXISTS anniversaries (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  event_date TEXT NOT NULL,
  recur_yearly INTEGER NOT NULL DEFAULT 1,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_anniversaries_event_date
  ON anniversaries(event_date);
INSERT OR REPLACE INTO settings (key, value)
  VALUES ('schema_contract', '15');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 16,
            description: "anniversary_lunar_calendar",
            sql: r#"
ALTER TABLE anniversaries ADD COLUMN calendar TEXT NOT NULL DEFAULT 'solar';
ALTER TABLE anniversaries ADD COLUMN lunar_month INTEGER;
ALTER TABLE anniversaries ADD COLUMN lunar_day INTEGER;
ALTER TABLE anniversaries ADD COLUMN lunar_leap INTEGER NOT NULL DEFAULT 0;
INSERT OR REPLACE INTO settings (key, value)
  VALUES ('schema_contract', '16');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 17,
            description: "desktop_widget_layer_default",
            sql: r#"
INSERT OR IGNORE INTO settings (key, value) VALUES ('desktop_widget_layer', 'bottom');
INSERT OR REPLACE INTO settings (key, value)
  VALUES ('schema_contract', '17');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 18,
            description: "repeat_generated_from_id",
            sql: r#"
ALTER TABLE tasks ADD COLUMN generated_from_id TEXT;
CREATE INDEX IF NOT EXISTS idx_tasks_generated_from
  ON tasks(generated_from_id);
INSERT OR REPLACE INTO settings (key, value)
  VALUES ('schema_contract', '18');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 19,
            description: "karma_ledger",
            sql: r#"
CREATE TABLE IF NOT EXISTS karma_ledger (
  id TEXT PRIMARY KEY,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  action TEXT NOT NULL,
  points INTEGER NOT NULL,
  entry_date TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(source_type, source_id, action)
);
INSERT OR REPLACE INTO settings (key, value)
  VALUES ('schema_contract', '19');
"#,
            kind: MigrationKind::Up,
        },
        // Keep migrations 20–21 for users who upgraded before the v1.5.39 rollback.
        Migration {
            version: 20,
            description: "memo_archived",
            sql: r#"
ALTER TABLE memos ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
INSERT OR REPLACE INTO settings (key, value)
  VALUES ('schema_contract', '20');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 21,
            description: "memo_format",
            sql: r#"
ALTER TABLE memos ADD COLUMN format TEXT NOT NULL DEFAULT 'markdown';
INSERT OR REPLACE INTO settings (key, value)
  VALUES ('schema_contract', '21');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 22,
            description: "observing_flow_ledger",
            sql: r#"
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS ledger_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('expense','income')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 12),
  icon TEXT NOT NULL DEFAULT 'dots',
  color TEXT NOT NULL DEFAULT '#8d99ab',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_builtin INTEGER NOT NULL DEFAULT 0 CHECK (is_builtin IN (0,1)),
  is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (id, kind), UNIQUE (kind, name)
);
CREATE TABLE IF NOT EXISTS ledger_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 16),
  kind TEXT NOT NULL DEFAULT 'custom' CHECK (kind IN ('cash','card','credit','alipay','wechat','custom')),
  color TEXT NOT NULL DEFAULT '#2f6fed',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS ledger_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('expense','income')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0 AND amount_cents <= 9999999999),
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  category_id INTEGER NOT NULL,
  account_id INTEGER NOT NULL REFERENCES ledger_accounts(id),
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 60),
  is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0,1)),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at TEXT,
  FOREIGN KEY (category_id, type) REFERENCES ledger_categories(id, kind)
);
CREATE TABLE IF NOT EXISTS ledger_budgets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  month TEXT NOT NULL UNIQUE CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (amount_cents >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_ledger_tx_date ON ledger_transactions(date DESC,id DESC) WHERE is_deleted=0;
CREATE INDEX IF NOT EXISTS idx_ledger_tx_cat ON ledger_transactions(category_id,date DESC) WHERE is_deleted=0;
CREATE INDEX IF NOT EXISTS idx_ledger_tx_acct ON ledger_transactions(account_id,date DESC) WHERE is_deleted=0;
CREATE INDEX IF NOT EXISTS idx_ledger_tx_deleted ON ledger_transactions(deleted_at) WHERE is_deleted=1;
INSERT OR IGNORE INTO ledger_categories(id,kind,name,icon,color,sort_order,is_builtin) VALUES
(1,'expense','餐饮','food','#ef8b62',10,1),(2,'expense','交通','car','#5d83e8',20,1),(3,'expense','购物','bag','#a174e8',30,1),(4,'expense','居住','home','#42a39b',40,1),(5,'expense','娱乐','play','#df72aa',50,1),(6,'expense','医疗','medical','#df6670',60,1),(7,'expense','教育','book','#4c9fe8',70,1),(8,'expense','人情','gift','#c78a3a',80,1),(9,'expense','旅行','plane','#3a936d',90,1),(10,'expense','其他','dots','#8d99ab',100,1),
(11,'income','工资','salary','#2f8f68',10,1),(12,'income','奖金','star','#d5a32b',20,1),(13,'income','理财','trend','#4c9fe8',30,1),(14,'income','兼职','zap','#966be0',40,1),(15,'income','退款','back','#dc73a8',50,1);
INSERT OR IGNORE INTO ledger_accounts(id,name,kind,color,sort_order) VALUES
(1,'现金','cash','#8090a7',10),(2,'储蓄卡','card','#2f6fed',20),(3,'信用卡','credit','#9a6bdd',30),(4,'支付宝','alipay','#2786e8',40),(5,'微信','wechat','#2f9a62',50);
INSERT OR IGNORE INTO settings(key,value) VALUES
('ledger_default_budget_cents','0'),('ledger_default_expense_category_id','1'),('ledger_default_income_category_id','11'),('ledger_default_account_id','2'),('ledger_hide_amount','false'),('hotkey.ledger.quick_add.enabled','true'),('hotkey.ledger.quick_add.accelerator','CommandOrControl+Shift+B');
INSERT OR REPLACE INTO settings(key,value) VALUES ('schema_contract','22');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 23,
            description: "cross_window_write_guards",
            sql: r#"
UPDATE tasks SET generated_from_id=NULL
WHERE generated_from_id IS NOT NULL AND id NOT IN (
  SELECT MIN(id) FROM tasks
  WHERE generated_from_id IS NOT NULL AND deleted_at IS NULL
  GROUP BY generated_from_id, due_date
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_tasks_repeat_occurrence
  ON tasks(generated_from_id, due_date)
  WHERE generated_from_id IS NOT NULL AND deleted_at IS NULL;
DELETE FROM app_notifications WHERE id NOT IN (
  SELECT MIN(id) FROM app_notifications
  WHERE task_id IS NOT NULL AND scheduled_at IS NOT NULL
  GROUP BY task_id, kind, scheduled_at
) AND task_id IS NOT NULL AND scheduled_at IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_app_notification_delivery
  ON app_notifications(task_id, kind, scheduled_at)
  WHERE task_id IS NOT NULL AND scheduled_at IS NOT NULL;
INSERT OR REPLACE INTO settings(key,value) VALUES('schema_contract','23');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 24,
            description: "configurable_global_hotkeys",
            sql: r#"
INSERT OR IGNORE INTO settings(key,value) VALUES
('hotkey.quick_add.enabled','true'),
('hotkey.quick_add.accelerator','CommandOrControl+Shift+N'),
('hotkey.inspiration.enabled','true'),
('hotkey.inspiration.accelerator','CommandOrControl+Shift+Space'),
('hotkey.command_palette.enabled','true'),
('hotkey.command_palette.accelerator','CommandOrControl+K');
INSERT OR REPLACE INTO settings(key,value) VALUES('schema_contract','24');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 25,
            description: "ledger_tags_and_more_hotkeys",
            sql: r#"
CREATE TABLE IF NOT EXISTS ledger_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 16),
  color TEXT NOT NULL DEFAULT '#5B8FF9',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS ledger_transaction_tags (
  transaction_id INTEGER NOT NULL REFERENCES ledger_transactions(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES ledger_tags(id) ON DELETE CASCADE,
  PRIMARY KEY (transaction_id, tag_id)
);
INSERT OR IGNORE INTO settings(key,value) VALUES
('hotkey.countdown.enabled','true'),
('hotkey.countdown.accelerator','CommandOrControl+Shift+T'),
('hotkey.countdown_toggle.enabled','true'),
('hotkey.countdown_toggle.accelerator','CommandOrControl+Shift+P'),
('hotkey.new_task.enabled','true'),
('hotkey.new_task.accelerator','CommandOrControl+N'),
('hotkey.open_today.enabled','true'),
('hotkey.open_today.accelerator','CommandOrControl+1'),
('hotkey.open_ledger.enabled','true'),
('hotkey.open_ledger.accelerator','CommandOrControl+2'),
('hotkey.toggle_privacy.enabled','true'),
('hotkey.toggle_privacy.accelerator','CommandOrControl+Shift+H');
INSERT OR REPLACE INTO settings(key,value) VALUES('schema_contract','25');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 26,
            description: "inspiration_collections",
            sql: r#"
CREATE TABLE IF NOT EXISTS inspiration_collections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 24),
  last_used_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
ALTER TABLE inspirations ADD COLUMN collection_id TEXT;
CREATE INDEX IF NOT EXISTS idx_inspirations_collection
  ON inspirations(collection_id, created_at DESC);
INSERT OR REPLACE INTO settings(key,value) VALUES('schema_contract','26');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 27,
            description: "separate_task_time_blocks_from_deadlines",
            sql: r#"
ALTER TABLE task_planning_metadata ADD COLUMN plan_date TEXT;
ALTER TABLE task_planning_metadata ADD COLUMN plan_start TEXT;
ALTER TABLE task_planning_metadata ADD COLUMN plan_end TEXT;
CREATE INDEX IF NOT EXISTS idx_task_planning_date
  ON task_planning_metadata(plan_date, plan_start);
INSERT OR REPLACE INTO settings(key,value) VALUES('schema_contract','27');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 28,
            description: "inspiration_source_urls",
            sql: r#"
ALTER TABLE inspirations ADD COLUMN source_url TEXT;
INSERT OR REPLACE INTO settings(key,value) VALUES('schema_contract','28');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 29,
            description: "focus_session_modes_and_notes",
            sql: r#"
ALTER TABLE focus_sessions ADD COLUMN mode TEXT NOT NULL DEFAULT 'pomodoro';
ALTER TABLE focus_sessions ADD COLUMN note TEXT NOT NULL DEFAULT '';
INSERT OR REPLACE INTO settings(key,value) VALUES('schema_contract','29');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 30,
            description: "habit_reminders_and_excused_days",
            sql: r#"
ALTER TABLE habits ADD COLUMN reminder_time TEXT;
CREATE TABLE IF NOT EXISTS habit_exceptions (
  id TEXT PRIMARY KEY,
  habit_id TEXT NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
  exception_date TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'excused' CHECK(kind='excused'),
  created_at TEXT NOT NULL,
  UNIQUE(habit_id, exception_date)
);
CREATE INDEX IF NOT EXISTS idx_habit_exceptions_date ON habit_exceptions(exception_date);
INSERT OR REPLACE INTO settings(key,value) VALUES('schema_contract','30');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 31,
            description: "ledger_recurring_drafts",
            sql: r#"
CREATE TABLE IF NOT EXISTS ledger_recurring (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK(type IN ('expense','income')),
  amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
  category_id INTEGER NOT NULL REFERENCES ledger_categories(id),
  account_id INTEGER NOT NULL REFERENCES ledger_accounts(id),
  note TEXT NOT NULL DEFAULT '',
  frequency TEXT NOT NULL CHECK(frequency IN ('weekly','monthly')),
  anchor_day INTEGER NOT NULL,
  next_due_date TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ledger_recurring_occurrences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recurring_id INTEGER NOT NULL REFERENCES ledger_recurring(id) ON DELETE CASCADE,
  due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed','skipped')),
  transaction_id INTEGER REFERENCES ledger_transactions(id) ON DELETE SET NULL,
  resolved_at TEXT,
  UNIQUE(recurring_id,due_date)
);
CREATE INDEX IF NOT EXISTS idx_ledger_recurring_pending
  ON ledger_recurring_occurrences(status,due_date);
INSERT OR REPLACE INTO settings(key,value) VALUES('schema_contract','31');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 32,
            description: "local_mind_maps",
            sql: r#"
CREATE TABLE IF NOT EXISTS mind_maps (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  root_json TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mind_maps_updated ON mind_maps(pinned DESC, updated_at DESC);
INSERT OR REPLACE INTO settings(key,value) VALUES('schema_contract','32');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 33,
            description: "knowledge_notes_and_flowcharts",
            sql: r#"
ALTER TABLE memos ADD COLUMN kind TEXT NOT NULL DEFAULT 'memo' CHECK(kind IN ('note','memo'));
CREATE TABLE IF NOT EXISTS flowcharts (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  graph_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_flowcharts_updated ON flowcharts(updated_at DESC);
INSERT OR REPLACE INTO settings(key,value) VALUES('schema_contract','33');
"#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 34,
            description: "knowledge_library_assets_and_links",
            sql: r#"
CREATE TABLE IF NOT EXISTS knowledge_notebooks (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS knowledge_metadata (
  owner_kind TEXT NOT NULL CHECK(owner_kind IN ('memo','mind-map','flowchart')),
  owner_id TEXT NOT NULL, notebook_id TEXT,
  tags_json TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY(owner_kind,owner_id)
);
CREATE INDEX IF NOT EXISTS idx_knowledge_notebook ON knowledge_metadata(notebook_id);
CREATE TABLE IF NOT EXISTS knowledge_assets (
  id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL,
  name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
  data_url TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_knowledge_assets_owner ON knowledge_assets(owner_kind,owner_id);
CREATE TABLE IF NOT EXISTS knowledge_links (
  id TEXT PRIMARY KEY, source_kind TEXT NOT NULL, source_id TEXT NOT NULL,
  target_kind TEXT NOT NULL, target_id TEXT NOT NULL, created_at TEXT NOT NULL,
  UNIQUE(source_kind,source_id,target_kind,target_id)
);
CREATE INDEX IF NOT EXISTS idx_knowledge_links_target ON knowledge_links(target_kind,target_id);
INSERT OR REPLACE INTO settings(key,value) VALUES('schema_contract','34');
"#,
            kind: MigrationKind::Up,
        },
    ]
}

#[tauri::command]
fn show_quick_add(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("quick-add") {
        window.show().map_err(|e| e.to_string())?;
        window.set_focus().map_err(|e| e.to_string())?;
        window
            .emit("quick-add:focus", ())
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn show_inspiration(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("inspiration") {
        window.show().map_err(|e| e.to_string())?;
        window.set_focus().map_err(|e| e.to_string())?;
        window.emit("inspiration:focus", ()).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn show_float(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("float") {
        window.show().map_err(|e| e.to_string())?;
        window.set_focus().map_err(|e| e.to_string())?;
        window
            .emit("float:focus", ())
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Minimize main window and open the float timer tab (used when a reminder starts).
#[tauri::command]
fn start_timer_ui(app: AppHandle) -> Result<(), String> {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.minimize();
    }
    if let Some(window) = app.get_webview_window("float") {
        window.show().map_err(|e| e.to_string())?;
        window.set_focus().map_err(|e| e.to_string())?;
        window
            .emit("float:timer", ())
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn hide_float(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("float") {
        window.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn show_notification_popup(app: AppHandle, notification: serde_json::Value) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("notification-popup") {
        if let Some(monitor) = window.current_monitor().map_err(|error| error.to_string())? {
            let origin = monitor.position();
            let size = monitor.size();
            let x = origin.x + size.width as i32 - 414;
            let y = origin.y + 42;
            window.set_position(Position::Physical(PhysicalPosition::new(x, y))).map_err(|error| error.to_string())?;
        }
        window.emit("notification:popup", notification).map_err(|error| error.to_string())?;
        window.show().map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn hide_labeled_windows(app: &AppHandle, labels: &[&str]) -> Result<(), String> {
    for label in labels {
        if let Some(window) = app.get_webview_window(label) {
            window
                .hide()
                .map_err(|error| format!("隐藏桌面组件 {label} 失败: {error}"))?;
        }
    }
    Ok(())
}

fn make_webview_transparent(window: &tauri::WebviewWindow) {
    let _ = window.set_background_color(Some(Color(0, 0, 0, 0)));
}

#[cfg(windows)]
fn prepare_widget_hit_testing(window: &tauri::WebviewWindow) -> Result<(), String> {
    // Keep the native WebView fully transparent. A non-zero background color
    // shows as a black rectangle in the rounded corners on Windows.
    window
        .set_background_color(Some(Color(0, 0, 0, 0)))
        .map_err(|error| error.to_string())
}

#[cfg(not(windows))]
fn prepare_widget_hit_testing(window: &tauri::WebviewWindow) -> Result<(), String> {
    window
        .set_background_color(Some(Color(0, 0, 0, 0)))
        .map_err(|error| error.to_string())
}

#[cfg(windows)]
fn send_widget_to_desktop_bottom(window: &tauri::WebviewWindow) -> Result<(), String> {
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_BOTTOM, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW,
    };
    let hwnd = window.hwnd().map_err(|error| error.to_string())?;
    unsafe {
        SetWindowPos(
            hwnd,
            Some(HWND_BOTTOM),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
        )
        .map_err(|error| format!("桌面组件置底失败: {error}"))?;
    }
    Ok(())
}

#[cfg(windows)]
fn stabilize_widget_layer(window: &tauri::WebviewWindow, stay_top: bool) -> Result<(), String> {
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_NOTOPMOST, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
        SWP_SHOWWINDOW,
    };
    let hwnd = window.hwnd().map_err(|error| error.to_string())?;
    unsafe {
        if stay_top {
            SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
            )
            .map_err(|error| format!("桌面组件层级初始化失败: {error}"))?;
            return Ok(());
        }
        SetWindowPos(
            hwnd,
            Some(HWND_NOTOPMOST),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
        )
        .map_err(|error| format!("桌面组件取消置顶失败: {error}"))?;
        send_widget_to_desktop_bottom(window)?;
    }
    Ok(())
}

#[cfg(windows)]
fn detach_window_owner(window: &tauri::WebviewWindow) {
    use windows::Win32::UI::WindowsAndMessaging::{GWLP_HWNDPARENT, SetWindowLongPtrW};
    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    unsafe {
        SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0);
    }
}

#[cfg(windows)]
unsafe extern "system" fn widget_frame_proc(
    hwnd: windows::Win32::Foundation::HWND,
    message: u32,
    wparam: windows::Win32::Foundation::WPARAM,
    lparam: windows::Win32::Foundation::LPARAM,
    id: usize,
    _data: usize,
) -> windows::Win32::Foundation::LRESULT {
    use windows::Win32::Foundation::{LPARAM, LRESULT};
    use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{WM_NCPAINT, WM_NCACTIVATE, WM_NCDESTROY};
    // UXTheme can paint a caption during activation changes without sending
    // WM_NCPAINT. These messages must not reach the default themed painter.
    const WM_NCUAHDRAWCAPTION: u32 = 0x00AE;
    const WM_NCUAHDRAWFRAME: u32 = 0x00AF;
    match message {
        WM_NCPAINT | WM_NCUAHDRAWCAPTION | WM_NCUAHDRAWFRAME => LRESULT(0),
        WM_NCACTIVATE => {
            use windows::Win32::UI::WindowsAndMessaging::{
                GetWindowLongPtrW, SetWindowLongPtrW, GWL_STYLE, WS_VISIBLE,
            };
            // The classic non-client painter can ignore the -1 repaint hint.
            // Keep Tao's focus bookkeeping, but mask visibility only while its
            // default activation handler runs. No ShowWindow/resize is issued.
            let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
            let visible = WS_VISIBLE.0 as isize;
            if style & visible != 0 {
                SetWindowLongPtrW(hwnd, GWL_STYLE, style & !visible);
            }
            let result = DefSubclassProc(hwnd, message, wparam, LPARAM(-1));
            if style & visible != 0 {
                let current = GetWindowLongPtrW(hwnd, GWL_STYLE);
                SetWindowLongPtrW(hwnd, GWL_STYLE, current | visible);
            }
            result
        },
        WM_NCDESTROY => {
            let _ = RemoveWindowSubclass(hwnd, Some(widget_frame_proc), id);
            DefSubclassProc(hwnd, message, wparam, lparam)
        }
        _ => DefSubclassProc(hwnd, message, wparam, lparam),
    }
}

#[cfg(windows)]
fn apply_frameless_tool_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, GWL_STYLE,
        SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_BORDER,
        WS_CAPTION, WS_DLGFRAME, WS_EX_APPWINDOW, WS_EX_CLIENTEDGE, WS_EX_DLGMODALFRAME,
        WS_EX_STATICEDGE, WS_EX_TOOLWINDOW, WS_EX_WINDOWEDGE, WS_MAXIMIZEBOX, WS_MINIMIZEBOX,
        WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
    };

    window.set_decorations(false).map_err(|e| e.to_string())?;
    window.set_shadow(false).map_err(|e| e.to_string())?;
    window.set_skip_taskbar(true).map_err(|e| e.to_string())?;

    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    unsafe {
        use windows::Win32::UI::Shell::SetWindowSubclass;
        if !SetWindowSubclass(hwnd, Some(widget_frame_proc), 0x475754, 0).as_bool() {
            return Err("安装桌面组件无边框绘制处理失败".into());
        }
        let style = (GetWindowLongPtrW(hwnd, GWL_STYLE) as u32
            & !(WS_CAPTION.0
                | WS_THICKFRAME.0
                | WS_BORDER.0
                | WS_DLGFRAME.0
                | WS_MINIMIZEBOX.0
                | WS_MAXIMIZEBOX.0
                | WS_SYSMENU.0))
            | WS_POPUP.0;
        SetWindowLongPtrW(hwnd, GWL_STYLE, style as isize);

        let ex = (GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32 | WS_EX_TOOLWINDOW.0)
            & !(WS_EX_APPWINDOW.0
                | WS_EX_CLIENTEDGE.0
                | WS_EX_WINDOWEDGE.0
                | WS_EX_DLGMODALFRAME.0
                | WS_EX_STATICEDGE.0);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex as isize);

        SetWindowPos(
            hwnd,
            None,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        )
        .map_err(|error| format!("窗口无边框刷新失败: {error}"))?;

        hide_widget_system_chrome(hwnd);
    }
    Ok(())
}

#[cfg(windows)]
unsafe fn hide_widget_system_chrome(hwnd: windows::Win32::Foundation::HWND) {
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DwmExtendFrameIntoClientArea, DWMWA_NCRENDERING_POLICY,
        DWMNCRP_DISABLED, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWINDOWATTRIBUTE, DWMWCP_DONOTROUND,
    };
    use windows::Win32::UI::Controls::MARGINS;

    // These windows draw all chrome in the WebView. Disable native frame
    // rendering as well as WS_CAPTION so activation cannot paint a title strip.
    let policy = DWMNCRP_DISABLED;
    let _ = DwmSetWindowAttribute(
        hwnd,
        DWMWA_NCRENDERING_POLICY,
        &policy as *const _ as *const std::ffi::c_void,
        std::mem::size_of_val(&policy) as u32,
    );
    let _ = DwmExtendFrameIntoClientArea(hwnd, &MARGINS::default());

    const DWMWA_BORDER_COLOR: DWMWINDOWATTRIBUTE = DWMWINDOWATTRIBUTE(34);
    const DWMWA_CAPTION_COLOR: DWMWINDOWATTRIBUTE = DWMWINDOWATTRIBUTE(35);
    const DWMWA_VISIBLE_FRAME_BORDER_THICKNESS: DWMWINDOWATTRIBUTE = DWMWINDOWATTRIBUTE(37);
    const DWMWA_COLOR_NONE: u32 = 0xFFFFFFFE;
    let none = DWMWA_COLOR_NONE;
    let thickness: u32 = 0;
    let _ = DwmSetWindowAttribute(
        hwnd,
        DWMWA_BORDER_COLOR,
        &none as *const u32 as *const std::ffi::c_void,
        std::mem::size_of::<u32>() as u32,
    );
    let _ = DwmSetWindowAttribute(
        hwnd,
        DWMWA_CAPTION_COLOR,
        &none as *const u32 as *const std::ffi::c_void,
        std::mem::size_of::<u32>() as u32,
    );
    let _ = DwmSetWindowAttribute(
        hwnd,
        DWMWA_VISIBLE_FRAME_BORDER_THICKNESS,
        &thickness as *const u32 as *const std::ffi::c_void,
        std::mem::size_of::<u32>() as u32,
    );
    let preference = DWMWCP_DONOTROUND;
    let _ = DwmSetWindowAttribute(
        hwnd,
        DWMWA_WINDOW_CORNER_PREFERENCE,
        &preference as *const _ as *const std::ffi::c_void,
        std::mem::size_of_val(&preference) as u32,
    );
}

fn pin_desktop_widget(
    _app: &AppHandle,
    window: &tauri::WebviewWindow,
    layer: &str,
) -> Result<(), String> {
    let stay_top = match layer {
        "top" => true,
        "bottom" => false,
        _ => return Err("无效的桌面组件层级".into()),
    };
    #[cfg_attr(not(windows), allow(unused_variables))]
    let already_visible = window.is_visible().unwrap_or(false);
    window.set_ignore_cursor_events(false).map_err(|e| e.to_string())?;
    window.set_focusable(true).map_err(|e| e.to_string())?;
    window.unminimize().map_err(|e| e.to_string())?;
    prepare_widget_hit_testing(window)?;
    window.show().map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        if !already_visible {
            detach_window_owner(window);
            apply_frameless_tool_window(window)?;
        } else if let Ok(hwnd) = window.hwnd() {
            unsafe {
                hide_widget_system_chrome(hwnd);
            }
        }
        clip_widget_rounded(window, widget_corner_radius_px(window.label()))?;
    }

    if stay_top {
        window.set_always_on_bottom(false).map_err(|e| e.to_string())?;
        window.set_always_on_top(true).map_err(|e| e.to_string())?;
        #[cfg(windows)]
        stabilize_widget_layer(window, true)?;
    } else {
        window.set_always_on_top(false).map_err(|e| e.to_string())?;
        window.set_always_on_bottom(false).map_err(|e| e.to_string())?;
        #[cfg(not(windows))]
        {
            window
                .set_always_on_bottom(true)
                .map_err(|e| e.to_string())?;
        }
        #[cfg(windows)]
        stabilize_widget_layer(window, false)?;
    }

    Ok(())
}

#[tauri::command]
fn open_main_window(app: AppHandle, nav: Option<String>) -> Result<(), String> {
    let nav = nav.filter(|value| !value.is_empty());
    if let Some(value) = nav.as_deref() {
        if !widget_nav_allowed(value) {
            return Err("无效的主界面导航目标".into());
        }
    }
    let Some(window) = app.get_webview_window("main") else {
        return Err("主窗口还没创建，请重启应用后再试".into());
    };
    window.show().map_err(|e| e.to_string())?;
    window.unminimize().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())?;
    if let Some(nav) = nav {
        let nav = if nav == "myday" { "today".to_string() } else { nav };
        app.emit_to("main", "widget:navigate", serde_json::json!({ "nav": nav }))
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn widget_nav_allowed(value: &str) -> bool {
    matches!(
        value,
        "today" | "myday" | "inbox" | "week" | "completed" | "all" | "board"
            | "calendar" | "tags" | "habits" | "reminders" | "review" | "growth"
            | "daily-reflection" | "inspirations" | "future-letters" | "anniversaries"
            | "memos" | "notes" | "mind-maps" | "flowcharts" | "trash" | "settings" | "projects" | "smart" | "toolbox"
            | "ledger" | "ledger-budget"
    )
}

fn widgets_visible(app: &AppHandle, labels: &[&str]) -> bool {
    labels.iter().any(|label| {
        app.get_webview_window(label)
            .and_then(|window| window.is_visible().ok())
            .unwrap_or(false)
    })
}

#[tauri::command]
fn apply_desktop_widget_layer(app: AppHandle, layer: Option<String>) -> Result<(), String> {
    let layer = resolve_widget_layer(layer)?;
    if widgets_visible(&app, &["widget-dashboard"]) {
        if let Some(window) = app.get_webview_window("widget-dashboard") {
            pin_desktop_widget(&app, &window, &layer)?;
        }
        return Ok(());
    }
    for label in ["widget-calendar", "widget-today", "widget-memo"] {
        if let Some(window) = app.get_webview_window(label) {
            if window.is_visible().unwrap_or(false) {
                pin_desktop_widget(&app, &window, &layer)?;
            }
        }
    }
    Ok(())
}

#[tauri::command]
fn show_desktop_widgets(app: AppHandle, layer: Option<String>) -> Result<(), String> {
    let layer = layer.unwrap_or_else(|| "bottom".into());
    let labels = ["widget-calendar", "widget-today", "widget-memo"];
    let initially_visible = labels.map(|label| {
        app.get_webview_window(label)
            .and_then(|window| window.is_visible().ok())
            .unwrap_or(false)
    });
    let mut shown = 0usize;
    for label in labels {
        if let Some(window) = app.get_webview_window(label) {
            if let Err(error) = pin_desktop_widget(&app, &window, &layer) {
                for (rollback_index, rollback_label) in labels.iter().enumerate() {
                    if !initially_visible[rollback_index] {
                        let _ = hide_labeled_windows(&app, &[*rollback_label]);
                    }
                }
                return Err(error);
            }
            shown += 1;
        }
    }
    if shown != labels.len() {
        for (index, label) in labels.iter().enumerate() {
            if !initially_visible[index] {
                let _ = hide_labeled_windows(&app, &[*label]);
            }
        }
        return Err("经典桌面组件窗口还没创建，请重启应用后再试".into());
    }
    hide_labeled_windows(&app, &["widget-dashboard"])?;
    Ok(())
}

#[tauri::command]
fn show_dashboard_strip(app: AppHandle, layer: Option<String>) -> Result<(), String> {
    let layer = layer.unwrap_or_else(|| "bottom".into());
    let Some(window) = app.get_webview_window("widget-dashboard") else {
        return Err("桌面仪表盘窗口还没创建，请重启应用后再试".into());
    };
    pin_desktop_widget(&app, &window, &layer)?;
    hide_labeled_windows(&app, &["widget-calendar", "widget-today", "widget-memo"])?;
    Ok(())
}

#[tauri::command]
fn show_calendar_widget(app: AppHandle, layer: Option<String>) -> Result<(), String> {
    let layer = resolve_widget_layer(layer)?;
    let Some(window) = app.get_webview_window("widget-calendar") else {
        return Err("日历组件窗口还没创建，请重启应用后再试".into());
    };
    pin_desktop_widget(&app, &window, &layer)?;
    hide_labeled_windows(&app, &["widget-dashboard", "widget-today", "widget-memo"])?;
    Ok(())
}

#[tauri::command]
fn toggle_desktop_widgets(
    app: AppHandle,
    mode: String,
    layer: Option<String>,
) -> Result<bool, String> {
    let classic = match mode.as_str() {
        "classic" => true,
        "dashboard" => false,
        _ => return Err("无效的桌面组件模式".into()),
    };
    let labels: &[&str] = if classic {
        &["widget-calendar", "widget-today", "widget-memo"]
    } else {
        &["widget-dashboard"]
    };

    if widgets_visible(&app, labels) {
        hide_labeled_windows(&app, labels)?;
        return Ok(false);
    }

    if classic {
        show_desktop_widgets(app, layer)?;
    } else {
        show_dashboard_strip(app, layer)?;
    }
    Ok(true)
}

fn position_shortcut_dock(window: &tauri::WebviewWindow) -> Result<(), String> {
    let monitor = window
        .primary_monitor()
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "找不到主显示器".to_string())?;
    let monitor_position = monitor.position();
    let monitor_size = monitor.size();
    let window_size = window.outer_size().map_err(|error| error.to_string())?;
    let scale = monitor.scale_factor();
    let bottom_margin = (24.0 * scale).round() as i32;
    let x = monitor_position.x
        + ((monitor_size.width as i32 - window_size.width as i32) / 2).max(0);
    let y = monitor_position.y
        + (monitor_size.height as i32 - window_size.height as i32 - bottom_margin).max(0);
    window
        .set_position(Position::Physical(PhysicalPosition::new(x, y)))
        .map_err(|error| error.to_string())
}

fn apply_shortcut_dock_glass(window: &tauri::WebviewWindow) -> Result<(), String> {
    window
        .set_background_color(Some(Color(0, 0, 0, 0)))
        .map_err(|e| e.to_string())?;
    window.set_shadow(false).map_err(|e| e.to_string())?;

    #[cfg(windows)]
    {
        window.set_effects(None).map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        let effects = EffectsBuilder::new()
            .state(EffectState::Active)
            .effect(Effect::HudWindow)
            .radius(24.0);
        window
            .set_effects(effects.build())
            .map_err(|e| e.to_string())?;
    }

    #[cfg(windows)]
    {
        apply_frameless_tool_window(window)?;
        clip_shortcut_dock_rounded(window)?;
    }
    Ok(())
}

#[tauri::command]
fn open_shortcut_from_dock(app: AppHandle, path: String) -> Result<(), String> {
    open_desktop_item(app.clone(), path)?;
    if let Some(window) = app.get_webview_window("widget-shortcuts") {
        #[cfg(windows)]
        {
            apply_frameless_tool_window(&window)?;
            clip_shortcut_dock_rounded(&window)?;
        }
    }
    Ok(())
}

const SHORTCUT_DOCK_RADIUS_PX: f64 = 24.0;

fn widget_corner_radius_px(label: &str) -> f64 {
    match label {
        "widget-dashboard" => 24.0,
        "widget-shortcuts" => SHORTCUT_DOCK_RADIUS_PX,
        _ => 18.0,
    }
}

#[cfg(windows)]
fn clip_widget_rounded(window: &tauri::WebviewWindow, radius_px: f64) -> Result<(), String> {
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND,
    };
    use windows::Win32::Graphics::Gdi::{CreateRoundRectRgn, SetWindowRgn};

    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::GetClientRect;

    let hwnd = window.hwnd().map_err(|error| error.to_string())?;
    if radius_px <= 0.0 {
        unsafe {
            SetWindowRgn(hwnd, None, true);
        }
        return Ok(());
    }
    let scale = window.scale_factor().unwrap_or(1.0);
    let mut rect = RECT::default();
    unsafe {
        GetClientRect(hwnd, &mut rect).map_err(|error| error.to_string())?;
    }
    let width = rect.right - rect.left;
    let height = rect.bottom - rect.top;
    if width <= 0 || height <= 0 {
        return Ok(());
    }
    let diameter = ((radius_px * scale).round() as i32).max(2) * 2;
    let preference = DWMWCP_DONOTROUND;
    let _ = unsafe {
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &preference as *const _ as *const std::ffi::c_void,
            std::mem::size_of_val(&preference) as u32,
        )
    };
    unsafe {
        let region = CreateRoundRectRgn(0, 0, width + 1, height + 1, diameter, diameter);
        SetWindowRgn(hwnd, Some(region), true);
    }
    Ok(())
}

#[cfg(windows)]
fn clip_shortcut_dock_rounded(window: &tauri::WebviewWindow) -> Result<(), String> {
    clip_widget_rounded(window, SHORTCUT_DOCK_RADIUS_PX)
}

fn refresh_widget_chrome(window: &tauri::WebviewWindow, label: &str) {
    #[cfg(windows)]
    {
        if !label.starts_with("widget-") {
            return;
        }
        if let Ok(hwnd) = window.hwnd() {
            unsafe {
                hide_widget_system_chrome(hwnd);
            }
        }
        let _ = clip_widget_rounded(window, widget_corner_radius_px(label));
    }
    #[cfg(not(windows))]
    {
        let _ = (window, label);
    }
}

fn resolve_widget_layer(layer: Option<String>) -> Result<String, String> {
    match layer.as_deref() {
        None | Some("") => Ok("bottom".into()),
        Some("top") | Some("bottom") => Ok(layer.unwrap()),
        _ => Err("无效的桌面组件层级".into()),
    }
}

fn present_shortcut_dock(
    app: &AppHandle,
    window: &tauri::WebviewWindow,
    layer: &str,
) -> Result<(), String> {
    pin_desktop_widget(app, window, layer)?;
    apply_shortcut_dock_glass(window)?;
    Ok(())
}

const SHORTCUT_DOCK_ENABLED: bool = false;

fn hide_shortcut_dock(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("widget-shortcuts") {
        let _ = window.hide();
    }
}

#[tauri::command]
fn show_shortcut_dock(app: AppHandle, layer: Option<String>) -> Result<(), String> {
    if !SHORTCUT_DOCK_ENABLED {
        hide_shortcut_dock(&app);
        return Ok(());
    }
    let layer = resolve_widget_layer(layer)?;
    let Some(window) = app.get_webview_window("widget-shortcuts") else {
        return Err("快捷方式停靠栏还没创建，请重启应用后再试".into());
    };
    position_shortcut_dock(&window)?;
    present_shortcut_dock(&app, &window, &layer)
}

#[tauri::command]
fn toggle_shortcut_dock(app: AppHandle, layer: Option<String>) -> Result<bool, String> {
    if !SHORTCUT_DOCK_ENABLED {
        hide_shortcut_dock(&app);
        return Ok(false);
    }
    let Some(window) = app.get_webview_window("widget-shortcuts") else {
        return Err("快捷方式停靠栏还没创建，请重启应用后再试".into());
    };
    if window.is_visible().unwrap_or(false) {
        window.hide().map_err(|error| error.to_string())?;
        return Ok(false);
    }
    show_shortcut_dock(app, layer)?;
    Ok(true)
}

#[tauri::command]
fn today_pending_count(count: i64) -> Result<i64, String> {
    Ok(count)
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct NativeReminder {
    reminder_id: String,
    task_id: String,
    title: String,
    body: String,
    fire_at_ms: u64,
}

#[derive(Default)]
struct ReminderScheduler {
    reminders: Mutex<HashMap<String, NativeReminder>>,
    changed: Condvar,
}

fn start_notification_scheduler(app: AppHandle, scheduler: Arc<ReminderScheduler>) {
    std::thread::spawn(move || {
        loop {
            let reminder = {
                let mut guard = scheduler.reminders.lock().unwrap_or_else(|e| e.into_inner());
                loop {
                    let next = guard
                        .values()
                        .min_by_key(|item| item.fire_at_ms)
                        .cloned();
                    let Some(next) = next else {
                        guard = scheduler
                            .changed
                            .wait(guard)
                            .unwrap_or_else(|e| e.into_inner());
                        continue;
                    };
                    let now_ms = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .unwrap_or_default()
                        .as_millis() as u64;
                    if next.fire_at_ms > now_ms {
                        let wait = Duration::from_millis(next.fire_at_ms - now_ms);
                        let result = scheduler
                            .changed
                            .wait_timeout(guard, wait)
                            .unwrap_or_else(|e| e.into_inner());
                        guard = result.0;
                        continue;
                    }
                    guard.remove(&next.reminder_id);
                    break next;
                }
            };

        let now_ms = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
        // After sleep, let the JS missed-reminder pass coalesce stale items
        // instead of showing every overdue in-process reminder at once.
        if now_ms.saturating_sub(reminder.fire_at_ms) > 2 * 60 * 1000 {
            continue;
        }
        let _ = app
            .notification()
            .builder()
            .title(&reminder.title)
            .body(&reminder.body)
            .show();
        let _ = app.emit(
            "native-reminder-fired",
            serde_json::json!({
                "id": reminder.reminder_id,
                "taskId": reminder.task_id,
                "title": reminder.title,
                "body": reminder.body,
                "firedAt": reminder.fire_at_ms
            }),
        );
        }
    });
}

#[tauri::command]
fn schedule_native_notification(
    scheduled: tauri::State<'_, Arc<ReminderScheduler>>,
    reminder_id: String,
    task_id: String,
    title: String,
    body: String,
    fire_at_ms: u64,
) -> Result<(), String> {
    let mut guard = scheduled.reminders.lock().map_err(|e| e.to_string())?;
    guard.insert(
        reminder_id.clone(),
        NativeReminder {
            reminder_id,
            task_id,
            title,
            body,
            fire_at_ms,
        },
    );
    drop(guard);
    scheduled.changed.notify_all();
    Ok(())
}

#[tauri::command]
fn cancel_native_notification(
    scheduled: tauri::State<'_, Arc<ReminderScheduler>>,
    reminder_id: String,
) -> Result<(), String> {
    scheduled
        .reminders
        .lock()
        .map_err(|e| e.to_string())?
        .remove(&reminder_id);
    scheduled.changed.notify_all();
    Ok(())
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OsReminderSyncResult {
    ok: bool,
    scheduled_count: usize,
    overflow_count: usize,
    truncated: bool,
    error: Option<String>,
    hosted_ids: Vec<String>,
}

#[tauri::command]
fn sync_native_notifications(
    scheduled: tauri::State<'_, Arc<ReminderScheduler>>,
    reminders: Vec<NativeReminder>,
) -> Result<OsReminderSyncResult, String> {
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let mapped: Vec<os_reminders::OsReminder> = reminders
        .iter()
        .map(|item| os_reminders::OsReminder {
            id: item.reminder_id.clone(),
            title: item.title.clone(),
            body: item.body.clone(),
            fire_at_ms: item.fire_at_ms,
        })
        .collect();
    let window = os_reminders::select_window(&mapped, now_ms);
    let os_error = os_reminders::sync(&window.windowed).err();
    let os_ok = os_error.is_none();
    let windowed_ids: std::collections::HashSet<String> =
        window.windowed.iter().map(|item| item.id.clone()).collect();

    let mut guard = scheduled.reminders.lock().map_err(|e| e.to_string())?;
    guard.clear();
    let in_process: Vec<NativeReminder> = if os_ok {
        reminders
            .into_iter()
            .filter(|item| item.fire_at_ms > now_ms && !windowed_ids.contains(&item.reminder_id))
            .collect()
    } else {
        reminders
            .into_iter()
            .filter(|item| item.fire_at_ms > now_ms)
            .collect()
    };
    guard.extend(
        in_process
            .into_iter()
            .map(|item| (item.reminder_id.clone(), item)),
    );
    drop(guard);
    scheduled.changed.notify_all();
    Ok(OsReminderSyncResult {
        ok: os_ok,
        scheduled_count: if os_ok { window.windowed.len() } else { 0 },
        overflow_count: if os_ok {
            window.overflow.len()
        } else {
            mapped.iter().filter(|item| item.fire_at_ms > now_ms).count()
        },
        truncated: os_ok && window.truncated,
        error: os_error,
        hosted_ids: if os_ok {
            window.windowed.iter().map(|item| item.id.clone()).collect()
        } else {
            Vec::new()
        },
    })
}

fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let quit = MenuItem::with_id(app, "quit", "退出应用", true, None::<&str>)?;
    let show = MenuItem::with_id(app, "show", "打开主窗口", true, None::<&str>)?;
    let float = MenuItem::with_id(app, "float", "倒计时浮窗", true, None::<&str>)?;
    let dashboard = MenuItem::with_id(app, "dashboard", "桌面仪表盘", true, None::<&str>)?;
    let widgets = MenuItem::with_id(app, "widgets", "经典桌面组件", true, None::<&str>)?;
    let today = MenuItem::with_id(app, "today", "今日待办", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &float, &dashboard, &widgets, &today, &quit])?;

    let mut builder = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("日进·拾光");
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    } else {
        eprintln!("tray: missing default window icon; continuing without tray icon image");
    }
    let _tray = builder
        .on_menu_event(|app, event| match event.id.as_ref() {
            "quit" => app.exit(0),
            "show" => {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            }
            "float" => {
                let _ = show_float(app.clone());
            }
            "dashboard" => {
                let _ = app.emit("tray:desktop-widgets", "dashboard");
            }
            "widgets" => {
                let _ = app.emit("tray:desktop-widgets", "classic");
            }
            "today" => {
                let _ = app.emit("tray:today", ());
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            }
        })
        .build(app)?;

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(Arc::new(ReminderScheduler::default()))
        .manage(database_transaction::TransactionRegistry::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("app-data")
                .setup(|app, _api| {
                    let app_data_dir = app.path().app_data_dir()?;
                    std::fs::create_dir_all(&app_data_dir)?;
                    apply_pending_database_restore(&app_data_dir)?;
                    app.manage(FreshDatabase(!app_data_dir.join("app.db").exists()));
                    if tauri::async_runtime::block_on(credentials::migrate_legacy_ai_key(&app_data_dir, &app.config().identifier)).is_err() {
                        eprintln!("AI 凭据迁移暂不可用，保留原数据库设置并继续启动");
                    }
                    create_startup_database_backup(&app_data_dir)?;
                    Ok(())
                })
                .build(),
        )
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(DB_URL, migrations())
                .build(),
        )
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![]),
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![
            show_quick_add,
            show_inspiration,
            show_float,
            start_timer_ui,
            hide_float,
            show_notification_popup,
            show_desktop_widgets,
            show_dashboard_strip,
            show_calendar_widget,
            toggle_desktop_widgets,
            apply_desktop_widget_layer,
            show_shortcut_dock,
            toggle_shortcut_dock,
            open_main_window,
            today_pending_count,
            schedule_native_notification,
            cancel_native_notification,
            sync_native_notifications,
            database_health,
            idle::idle_seconds,
            execute_database_batch,
            database_transaction::begin_database_transaction,
            database_transaction::database_transaction_execute,
            database_transaction::database_transaction_select,
            database_transaction::end_database_transaction,
            credentials::get_ai_api_key,
            credentials::set_ai_api_key,
            list_database_backups,
            create_database_backup,
            schedule_database_restore,
            cancel_database_restore,
            open_data_directory,
            restart_app,
            scan_desktop,
            list_desktop_shortcuts,
            desktop_shortcut_icon,
            preview_desktop_organize,
            apply_desktop_organize,
            undo_desktop_organize,
            open_shortcut_from_dock,
            open_desktop_item,
            get_wallpaper_library,
            import_wallpapers,
            apply_wallpaper,
            remove_wallpaper,
            update_wallpaper_settings
        ])
        .setup(|app| {
            if app.state::<FreshDatabase>().0 {
                apply_fresh_privacy_default(app.handle()).map_err(std::io::Error::other)?;
            }
            start_wallpaper_scheduler(app.handle().clone());
            let scheduler = Arc::clone(app.state::<Arc<ReminderScheduler>>().inner());
            start_notification_scheduler(app.handle().clone(), scheduler);
            setup_tray(app.handle())?;
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.set_title("日进·拾光 · Grow with Time");
                let app_handle = app.handle().clone();
                main.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        if let Some(w) = app_handle.get_webview_window("main") {
                            let _ = w.hide();
                            let _ = app_handle.emit("main:hidden-to-tray", ());
                        }
                    }
                });
            }
            if let Some(float) = app.get_webview_window("float") {
                make_webview_transparent(&float);
                let app_handle = app.handle().clone();
                float.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        if let Some(w) = app_handle.get_webview_window("float") {
                            let _ = w.hide();
                        }
                    }
                });
            }
            for label in [
                "quick-add",
                "inspiration",
                "notification-popup",
                "widget-dashboard",
                "widget-shortcuts",
                "widget-calendar",
                "widget-today",
                "widget-memo",
            ] {
                if let Some(window) = app.get_webview_window(label) {
                    make_webview_transparent(&window);
                    if label == "widget-shortcuts" && !SHORTCUT_DOCK_ENABLED {
                        let _ = window.hide();
                    }
                    let app_handle = app.handle().clone();
                    let window_label = label.to_string();
                    window.on_window_event(move |event| {
                        match event {
                            WindowEvent::CloseRequested { api, .. } => {
                                api.prevent_close();
                                if let Some(w) = app_handle.get_webview_window(&window_label) {
                                    let _ = w.hide();
                                }
                            }
                            WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                                if let Some(w) = app_handle.get_webview_window(&window_label) {
                                    refresh_widget_chrome(&w, &window_label);
                                }
                            }
                            _ => {}
                        }
                    });
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .unwrap_or_else(|error| {
            let message = format!(
                "Grow with Time 无法启动。\n\n{}\n\n你的任务数据仍保存在本机，请不要删除应用数据目录。",
                error
            );
            show_startup_error(&message);
        });
}

#[cfg(test)]
mod migration_upgrade_tests {
    use super::*;

    #[test]
    fn released_v1_6_4_schema_upgrades_without_losing_records() {
        tauri::async_runtime::block_on(async {
            let mut connection = SqliteConnection::connect("sqlite::memory:").await.unwrap();
            for migration in migrations().iter().filter(|item| item.version <= 24) {
                sqlx::raw_sql(migration.sql).execute(&mut connection).await.unwrap();
            }
            sqlx::query("INSERT INTO tasks (id,title,created_at,updated_at) VALUES ('old-task','旧任务','2026-09-01','2026-09-01')")
                .execute(&mut connection).await.unwrap();
            sqlx::query("INSERT INTO inspirations (id,content,created_at,updated_at) VALUES ('old-note','旧灵感','2026-09-01','2026-09-01')")
                .execute(&mut connection).await.unwrap();
            for migration in migrations().iter().filter(|item| item.version > 24 && item.version <= 32) {
                sqlx::raw_sql(migration.sql).execute(&mut connection).await.unwrap();
            }
            sqlx::query("INSERT INTO memos (id,title,content,pinned,archived,format,created_at,updated_at) VALUES ('old-memo','旧备忘','原有内容',0,0,'markdown','2026-09-01','2026-09-01')")
                .execute(&mut connection).await.unwrap();
            for migration in migrations().iter().filter(|item| item.version > 32) {
                sqlx::raw_sql(migration.sql).execute(&mut connection).await.unwrap();
            }
            let contract: String = sqlx::query_scalar("SELECT value FROM settings WHERE key='schema_contract'")
                .fetch_one(&mut connection).await.unwrap();
            let task: String = sqlx::query_scalar("SELECT title FROM tasks WHERE id='old-task'")
                .fetch_one(&mut connection).await.unwrap();
            let note: String = sqlx::query_scalar("SELECT content FROM inspirations WHERE id='old-note'")
                .fetch_one(&mut connection).await.unwrap();
            let memo_kind: String = sqlx::query_scalar("SELECT kind FROM memos WHERE id='old-memo'")
                .fetch_one(&mut connection).await.unwrap();
            let flowcharts_table: String = sqlx::query_scalar("SELECT name FROM sqlite_master WHERE type='table' AND name='flowcharts'")
                .fetch_one(&mut connection).await.unwrap();
            assert_eq!(contract, "34");
            assert_eq!(task, "旧任务");
            assert_eq!(note, "旧灵感");
            assert_eq!(memo_kind, "memo");
            assert_eq!(flowcharts_table, "flowcharts");
        });
    }
}
