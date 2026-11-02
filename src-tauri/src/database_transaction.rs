use serde_json::{Map, Value};
use sqlx::{sqlite::{SqliteArguments, SqliteConnectOptions, SqliteRow}, Column, Connection, Row, Sqlite, SqliteConnection, TypeInfo, ValueRef};
use std::{collections::HashMap, sync::{atomic::{AtomicU64, Ordering}, Arc, Mutex}, time::Duration};
use tauri::{AppHandle, Manager, State};

type SharedConnection = Arc<tauri::async_runtime::Mutex<SqliteConnection>>;

#[derive(Default)]
pub struct TransactionRegistry {
    next_id: AtomicU64,
    connections: Mutex<HashMap<String, SharedConnection>>,
}

fn bind_values<'q>(sql: &'q str, params: Vec<Value>) -> Result<sqlx::query::Query<'q, Sqlite, SqliteArguments<'q>>, String> {
    let mut query = sqlx::query(sql);
    for value in params {
        query = match value {
            Value::Null => query.bind(Option::<String>::None),
            Value::Bool(value) => query.bind(if value { 1_i64 } else { 0_i64 }),
            Value::Number(value) => {
                if let Some(integer) = value.as_i64() { query.bind(integer) }
                else if let Some(unsigned) = value.as_u64() {
                    query.bind(i64::try_from(unsigned).map_err(|_| "数据库参数超出整数范围".to_string())?)
                } else if let Some(float) = value.as_f64() { query.bind(float) }
                else { return Err("数据库数值参数无效".into()); }
            }
            Value::String(value) => query.bind(value),
            _ => return Err("数据库事务不接受对象或数组参数".into()),
        };
    }
    Ok(query)
}

fn row_to_json(row: SqliteRow) -> Result<Value, String> {
    let mut result = Map::new();
    for (index, column) in row.columns().iter().enumerate() {
        let raw = row.try_get_raw(index).map_err(|error| error.to_string())?;
        let value = if raw.is_null() {
            Value::Null
        } else {
            match raw.type_info().name() {
                "INTEGER" => Value::from(row.try_get::<i64, _>(index).map_err(|error| error.to_string())?),
                "REAL" => Value::from(row.try_get::<f64, _>(index).map_err(|error| error.to_string())?),
                "TEXT" => Value::from(row.try_get::<String, _>(index).map_err(|error| error.to_string())?),
                other => return Err(format!("不支持的数据库字段类型：{other}")),
            }
        };
        result.insert(column.name().to_string(), value);
    }
    Ok(Value::Object(result))
}

fn lookup(registry: &TransactionRegistry, id: &str) -> Result<SharedConnection, String> {
    registry.connections.lock().map_err(|error| error.to_string())?
        .get(id).cloned().ok_or_else(|| "数据库事务已结束".to_string())
}

#[tauri::command]
pub async fn begin_database_transaction(app: AppHandle, registry: State<'_, TransactionRegistry>, read_only: Option<bool>) -> Result<String, String> {
    let path = app.path().app_data_dir().map_err(|error| error.to_string())?.join("app.db");
    let options = SqliteConnectOptions::new().filename(path).create_if_missing(false)
        .foreign_keys(true).busy_timeout(Duration::from_secs(10));
    let mut connection = SqliteConnection::connect_with(&options).await.map_err(|error| error.to_string())?;
    if read_only.unwrap_or(false) {
        sqlx::query("PRAGMA query_only=ON").execute(&mut connection).await.map_err(|error| error.to_string())?;
    }
    sqlx::query(if read_only.unwrap_or(false) { "BEGIN" } else { "BEGIN IMMEDIATE" })
        .execute(&mut connection).await.map_err(|error| error.to_string())?;
    let id = registry.next_id.fetch_add(1, Ordering::Relaxed).to_string();
    registry.connections.lock().map_err(|error| error.to_string())?
        .insert(id.clone(), Arc::new(tauri::async_runtime::Mutex::new(connection)));
    let timeout_id = id.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(120)).await;
        let registry = app.state::<TransactionRegistry>();
        let connection = registry.connections.lock().ok()
            .and_then(|mut connections| connections.remove(&timeout_id));
        if let Some(connection) = connection {
            let mut connection = connection.lock().await;
            let _ = sqlx::query("ROLLBACK").execute(&mut *connection).await;
        }
    });
    Ok(id)
}

#[tauri::command]
pub async fn database_transaction_execute(registry: State<'_, TransactionRegistry>, id: String, sql: String, params: Vec<Value>) -> Result<Value, String> {
    let connection = lookup(&registry, &id)?;
    let mut connection = connection.lock().await;
    let result = bind_values(&sql, params)?.execute(&mut *connection).await.map_err(|error| error.to_string())?;
    Ok(serde_json::json!({ "rowsAffected": result.rows_affected(), "lastInsertId": result.last_insert_rowid() }))
}

#[tauri::command]
pub async fn database_transaction_select(registry: State<'_, TransactionRegistry>, id: String, sql: String, params: Vec<Value>) -> Result<Vec<Value>, String> {
    let connection = lookup(&registry, &id)?;
    let mut connection = connection.lock().await;
    let rows = bind_values(&sql, params)?.fetch_all(&mut *connection).await.map_err(|error| error.to_string())?;
    rows.into_iter().map(row_to_json).collect()
}

#[tauri::command]
pub async fn end_database_transaction(registry: State<'_, TransactionRegistry>, id: String, commit: bool) -> Result<(), String> {
    let connection = registry.connections.lock().map_err(|error| error.to_string())?
        .remove(&id).ok_or_else(|| "数据库事务已结束".to_string())?;
    let mut connection = connection.lock().await;
    sqlx::query(if commit { "COMMIT" } else { "ROLLBACK" })
        .execute(&mut *connection).await.map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bound_values_and_failed_write_roll_back_together() {
        tauri::async_runtime::block_on(async {
            let mut connection = SqliteConnection::connect("sqlite::memory:").await.unwrap();
            sqlx::query("CREATE TABLE records (id INTEGER PRIMARY KEY, title TEXT, amount REAL, note TEXT)")
                .execute(&mut connection).await.unwrap();
            sqlx::query("BEGIN IMMEDIATE").execute(&mut connection).await.unwrap();
            bind_values("INSERT INTO records (id, title, amount, note) VALUES ($1,$2,$3,$4)",
                vec![Value::from(1), Value::from("待办"), Value::from(2.5), Value::Null])
                .unwrap().execute(&mut connection).await.unwrap();
            let row = sqlx::query("SELECT * FROM records").fetch_one(&mut connection).await.unwrap();
            let json = row_to_json(row).unwrap();
            assert_eq!(json["title"], "待办");
            assert_eq!(json["amount"], 2.5);
            assert!(json["note"].is_null());
            let failed = bind_values("INSERT INTO records (id, title) VALUES ($1,$2)",
                vec![Value::from(1), Value::from("重复")])
                .unwrap().execute(&mut connection).await;
            assert!(failed.is_err());
            sqlx::query("ROLLBACK").execute(&mut connection).await.unwrap();
            let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM records")
                .fetch_one(&mut connection).await.unwrap();
            assert_eq!(count, 0);
        });
    }
}
