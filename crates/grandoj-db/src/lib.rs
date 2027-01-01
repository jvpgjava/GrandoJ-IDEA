use grandoj_core::CoreError;
use grandoj_vfs::resolve_workspace_path;
use rusqlite::Connection;
use rusqlite::types::ValueRef;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::Instant;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DbColumnInfo {
    pub name: String,
    pub col_type: String,
    pub primary_key: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DbTableInfo {
    pub name: String,
    pub table_type: String,
    pub columns: Vec<DbColumnInfo>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DbQueryResult {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<String>>,
    pub rows_affected: usize,
    pub duration_ms: u64,
}

fn format_value(val: ValueRef<'_>) -> String {
    match val {
        ValueRef::Null => "NULL".to_string(),
        ValueRef::Integer(i) => i.to_string(),
        ValueRef::Real(f) => f.to_string(),
        ValueRef::Text(bytes) => String::from_utf8_lossy(bytes).into_owned(),
        ValueRef::Blob(bytes) => format!("<BLOB {} bytes>", bytes.len()),
    }
}

/// Lista tabelas e colunas de um banco SQLite dentro do workspace.
pub fn list_tables(root: &Path, db_relative_path: &str) -> Result<Vec<DbTableInfo>, CoreError> {
    let full = resolve_workspace_path(root, db_relative_path)?;
    let conn = Connection::open(full)
        .map_err(|e| CoreError::InvalidPath(format!("erro ao abrir SQLite: {e}")))?;

    let mut stmt = conn
        .prepare(
            "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .map_err(|e| CoreError::InvalidPath(format!("erro ao consultar sqlite_master: {e}")))?;

    let raw_tables: Vec<(String, String)> = stmt
        .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
        .map_err(|e| CoreError::InvalidPath(format!("erro ao ler tabelas: {e}")))?
        .filter_map(Result::ok)
        .collect();

    let mut tables = Vec::new();
    for (name, table_type) in raw_tables {
        let escaped = name.replace('"', "\"\"");
        let pragma = format!("PRAGMA table_info(\"{escaped}\")");
        let mut col_stmt = conn
            .prepare(&pragma)
            .map_err(|e| CoreError::InvalidPath(format!("erro em PRAGMA table_info: {e}")))?;

        let columns: Vec<DbColumnInfo> = col_stmt
            .query_map([], |row| {
                Ok(DbColumnInfo {
                    name: row.get::<_, String>(1)?,
                    col_type: row.get::<_, String>(2)?,
                    primary_key: row.get::<_, i64>(5)? > 0,
                })
            })
            .map_err(|e| CoreError::InvalidPath(format!("erro ao ler colunas: {e}")))?
            .filter_map(Result::ok)
            .collect();

        tables.push(DbTableInfo {
            name,
            table_type,
            columns,
        });
    }

    Ok(tables)
}

/// Executa uma query SQL (SELECT/PRAGMA ou DML/DDL) em um banco SQLite do workspace.
pub fn execute_query(
    root: &Path,
    db_relative_path: &str,
    sql: &str,
    limit: usize,
) -> Result<DbQueryResult, CoreError> {
    let trimmed = sql.trim();
    if trimmed.is_empty() {
        return Err(CoreError::InvalidPath("consulta SQL vazia".into()));
    }

    let full = resolve_workspace_path(root, db_relative_path)?;
    let conn = Connection::open(full)
        .map_err(|e| CoreError::InvalidPath(format!("erro ao abrir SQLite: {e}")))?;

    let started = Instant::now();
    let upper = trimmed.to_ascii_uppercase();
    let returns_rows =
        upper.starts_with("SELECT") || upper.starts_with("PRAGMA") || upper.starts_with("WITH");

    if returns_rows {
        let mut stmt = conn
            .prepare(trimmed)
            .map_err(|e| CoreError::InvalidPath(format!("SQL inválido: {e}")))?;

        let col_count = stmt.column_count();
        let columns: Vec<String> = (0..col_count)
            .map(|i| stmt.column_name(i).unwrap_or("?").to_string())
            .collect();

        let max_rows = limit.clamp(1, 500);
        let mut rows_iter = stmt
            .query([])
            .map_err(|e| CoreError::InvalidPath(format!("erro ao executar SELECT: {e}")))?;

        let mut rows = Vec::new();
        while let Some(row) = rows_iter
            .next()
            .map_err(|e| CoreError::InvalidPath(format!("erro ao ler linha: {e}")))?
        {
            if rows.len() >= max_rows {
                break;
            }
            let mut vals = Vec::with_capacity(col_count);
            for i in 0..col_count {
                let v = row
                    .get_ref(i)
                    .map(format_value)
                    .unwrap_or_else(|_| "ERR".to_string());
                vals.push(v);
            }
            rows.push(vals);
        }

        Ok(DbQueryResult {
            columns,
            rows_affected: rows.len(),
            rows,
            duration_ms: started.elapsed().as_millis() as u64,
        })
    } else {
        let rows_affected = conn
            .execute(trimmed, [])
            .map_err(|e| CoreError::InvalidPath(format!("erro ao executar SQL: {e}")))?;
        Ok(DbQueryResult {
            columns: vec!["status".into()],
            rows: vec![vec![format!("{rows_affected} linha(s) afetada(s)")]],
            rows_affected,
            duration_ms: started.elapsed().as_millis() as u64,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("grandoj_db_{name}_{nanos}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn creates_table_inserts_lists_schema_and_queries_sqlite() {
        let dir = make_temp_dir("sqlite");
        execute_query(
            &dir,
            "data.sqlite",
            "CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT NOT NULL)",
            50,
        )
        .expect("create table");

        execute_query(
            &dir,
            "data.sqlite",
            "INSERT INTO projects (id, name) VALUES (1, 'GrandoJ-IDEA')",
            50,
        )
        .expect("insert");

        let tables = list_tables(&dir, "data.sqlite").expect("list tables");
        assert_eq!(tables.len(), 1);
        assert_eq!(tables[0].name, "projects");
        assert_eq!(tables[0].columns.len(), 2);

        let result = execute_query(&dir, "data.sqlite", "SELECT id, name FROM projects", 50)
            .expect("select");
        assert_eq!(result.columns, vec!["id", "name"]);
        assert_eq!(result.rows, vec![vec!["1", "GrandoJ-IDEA"]]);

        let _ = fs::remove_dir_all(&dir);
    }
}
