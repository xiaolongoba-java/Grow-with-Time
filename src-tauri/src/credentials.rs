use keyring::{Entry, Error as KeyringError};
use sqlx::{Connection, SqliteConnection};
use std::path::Path;
use tauri::AppHandle;

const AI_KEY: &str = "ai_api_key";
const DEFAULT_BASE_URL: &str = "https://api.openai.com/v1";

fn key_entry(service: &str, base_url: &str) -> Result<Entry, String> {
    Entry::new(service, base_url).map_err(|error| error.to_string())
}

/// Move a legacy plaintext key before any new database snapshot is created.
pub async fn migrate_legacy_ai_key(app_data_dir: &Path, service: &str) -> Result<(), String> {
    let path = app_data_dir.join("app.db");
    if !path.exists() { return Ok(()); }
    let options = sqlx::sqlite::SqliteConnectOptions::new()
        .filename(path).create_if_missing(false);
    let mut connection = SqliteConnection::connect_with(&options)
        .await.map_err(|error| error.to_string())?;
    let has_settings: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='settings'"
    ).fetch_one(&mut connection).await.map_err(|error| error.to_string())?;
    if has_settings == 0 { return Ok(()); }
    let legacy: Option<String> = sqlx::query_scalar(
        "SELECT value FROM settings WHERE key=? LIMIT 1"
    ).bind(AI_KEY).fetch_optional(&mut connection).await.map_err(|error| error.to_string())?;
    if let Some(value) = legacy.filter(|value| !value.is_empty()) {
        let base_url: Option<String> = sqlx::query_scalar(
            "SELECT value FROM settings WHERE key='ai_base_url' LIMIT 1"
        ).fetch_optional(&mut connection).await.map_err(|error| error.to_string())?;
        let entry = key_entry(service, base_url.as_deref().filter(|url| !url.is_empty()).unwrap_or(DEFAULT_BASE_URL))?;
        match entry.get_password() {
            Ok(_) => {},
            Err(KeyringError::NoEntry) => entry.set_password(&value).map_err(|error| error.to_string())?,
            Err(error) => return Err(error.to_string()),
        }
        sqlx::query("UPDATE settings SET value='' WHERE key=?")
            .bind(AI_KEY).execute(&mut connection).await.map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn get_ai_api_key(app: AppHandle, base_url: String) -> Result<String, String> {
    match key_entry(&app.config().identifier, &base_url)?.get_password() {
        Ok(value) => Ok(value),
        Err(KeyringError::NoEntry) => Ok(String::new()),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
pub fn set_ai_api_key(app: AppHandle, base_url: String, value: String) -> Result<(), String> {
    let entry = key_entry(&app.config().identifier, &base_url)?;
    if value.is_empty() {
        match entry.delete_credential() {
            Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
            Err(error) => Err(error.to_string()),
        }
    } else {
        entry.set_password(&value).map_err(|error| error.to_string())
    }
}
