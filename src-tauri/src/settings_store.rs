use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelProfile {
    pub id: String,
    pub name: String,
    pub model: String,
    pub fallback_model: String,
    pub base_url: String,
    pub api_key: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AppearanceSettings {
    pub theme: String,
    pub accent_color: String,
    pub font_size: String,
    pub compact_mode: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerConfig {
    pub id: String,
    pub name: String,
    pub command: String,
    pub env: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunSettings {
    pub active_model_profile_id: String,
    pub model_profiles: Vec<ModelProfile>,
    pub appearance: AppearanceSettings,
    pub mcp_servers: Vec<McpServerConfig>,
    pub cwd: String,
    pub max_turns: u32,
    pub permission_mode: String,
    pub allowed_tools: String,
    pub disallowed_tools: String,
    pub system_prompt: String,
}

pub fn sanitize_run_settings(mut settings: RunSettings) -> RunSettings {
    for profile in &mut settings.model_profiles {
        profile.api_key.clear();
    }
    settings
}

pub fn load_run_settings_from_path(path: impl AsRef<Path>) -> rusqlite::Result<Option<RunSettings>> {
    let connection = open_settings_database(path)?;
    let mut statement = connection.prepare("SELECT value FROM app_settings WHERE key = 'run_settings'")?;
    let mut rows = statement.query([])?;

    match rows.next()? {
        Some(row) => {
            let settings_json: String = row.get(0)?;
            let settings = serde_json::from_str(&settings_json)
                .map_err(|error| rusqlite::Error::ToSqlConversionFailure(error.into()))?;
            Ok(Some(settings))
        }
        None => Ok(None),
    }
}

pub fn save_run_settings_to_path(path: impl AsRef<Path>, settings: RunSettings) -> rusqlite::Result<()> {
    let connection = open_settings_database(path)?;
    let settings_json = serde_json::to_string(&sanitize_run_settings(settings))
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(error.into()))?;

    save_json_value(&connection, "run_settings", settings_json)?;

    Ok(())
}

pub fn load_workspace_state_from_path(path: impl AsRef<Path>) -> rusqlite::Result<Option<serde_json::Value>> {
    let connection = open_settings_database(path)?;
    let mut statement = connection.prepare("SELECT value FROM app_settings WHERE key = 'workspace_state'")?;
    let mut rows = statement.query([])?;

    match rows.next()? {
        Some(row) => {
            let state_json: String = row.get(0)?;
            let state = serde_json::from_str(&state_json)
                .map_err(|error| rusqlite::Error::ToSqlConversionFailure(error.into()))?;
            Ok(Some(state))
        }
        None => Ok(None),
    }
}

pub fn save_workspace_state_to_path(path: impl AsRef<Path>, state: serde_json::Value) -> rusqlite::Result<()> {
    let connection = open_settings_database(path)?;
    let state_json = serde_json::to_string(&state)
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(error.into()))?;

    save_json_value(&connection, "workspace_state", state_json)?;

    Ok(())
}

fn save_json_value(connection: &rusqlite::Connection, key: &str, value: String) -> rusqlite::Result<()> {
    connection.execute(
        "INSERT INTO app_settings (key, value, updated_at)
         VALUES (?1, ?2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        (key, value),
    )?;

    Ok(())
}

fn open_settings_database(path: impl AsRef<Path>) -> rusqlite::Result<rusqlite::Connection> {
    if let Some(parent) = path.as_ref().parent() {
        std::fs::create_dir_all(parent).map_err(|error| rusqlite::Error::ToSqlConversionFailure(error.into()))?;
    }

    let connection = rusqlite::Connection::open(path)?;
    connection.execute_batch(
        "CREATE TABLE IF NOT EXISTS app_settings (
            key TEXT PRIMARY KEY NOT NULL,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        );",
    )?;
    Ok(connection)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_settings() -> RunSettings {
        RunSettings {
            active_model_profile_id: "profile-company".to_string(),
            model_profiles: vec![ModelProfile {
                id: "profile-company".to_string(),
                name: "Company Gateway".to_string(),
                model: "deepseek-v4-pro".to_string(),
                fallback_model: "claude-fallback".to_string(),
                base_url: "https://gateway.example.test".to_string(),
                api_key: "sk-should-not-persist".to_string(),
            }],
            appearance: AppearanceSettings {
                theme: "dark".to_string(),
                accent_color: "blue".to_string(),
                font_size: "normal".to_string(),
                compact_mode: true,
            },
            mcp_servers: vec![McpServerConfig {
                id: "mcp-filesystem".to_string(),
                name: "Filesystem".to_string(),
                command: "npx -y @modelcontextprotocol/server-filesystem".to_string(),
                env: "ROOT=/Users/matrixy".to_string(),
                enabled: true,
            }],
            cwd: "/Users/matrixy/project".to_string(),
            max_turns: 7,
            permission_mode: "acceptEdits".to_string(),
            allowed_tools: "Read, Edit".to_string(),
            disallowed_tools: "Bash".to_string(),
            system_prompt: "Be concise.".to_string(),
        }
    }

    #[test]
    fn sqlite_store_round_trips_run_settings_without_api_keys() {
        let db_path = std::env::temp_dir().join(format!(
            "codebench-settings-{}.sqlite",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&db_path);

        save_run_settings_to_path(&db_path, sample_settings()).expect("settings should save");
        let loaded = load_run_settings_from_path(&db_path)
            .expect("settings should load")
            .expect("settings should exist");
        let raw_db = std::fs::read(&db_path).expect("database should exist");
        let raw_db = String::from_utf8_lossy(&raw_db);

        assert_eq!(loaded.model_profiles[0].name, "Company Gateway");
        assert_eq!(loaded.model_profiles[0].model, "deepseek-v4-pro");
        assert_eq!(loaded.model_profiles[0].api_key, "");
        assert_eq!(loaded.appearance.theme, "dark");
        assert_eq!(loaded.appearance.accent_color, "blue");
        assert_eq!(loaded.mcp_servers[0].name, "Filesystem");
        assert!(!raw_db.contains("sk-should-not-persist"));

        let _ = std::fs::remove_file(&db_path);
    }

    #[test]
    fn sqlite_store_round_trips_workspace_state() {
        let db_path = std::env::temp_dir().join(format!(
            "codebench-workspace-{}.sqlite",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&db_path);
        let state = serde_json::json!({
            "activeThreadId": "thread-1",
            "projects": [{
                "id": "project-1",
                "name": "demo-app",
                "path": "/Users/matrixy/demo-app",
                "threads": [{
                    "id": "thread-1",
                    "title": "新对话",
                    "age": "刚刚",
                    "status": "active"
                }]
            }],
            "runStateByThread": {
                "thread-1": {
                    "transcript": [{"id": "message-1", "text": "hello"}],
                    "changedFiles": [],
                    "approval": "pending",
                    "expandedFiles": false,
                    "status": "idle"
                }
            }
        });

        save_workspace_state_to_path(&db_path, state.clone()).expect("workspace state should save");
        let loaded = load_workspace_state_from_path(&db_path)
            .expect("workspace state should load")
            .expect("workspace state should exist");

        assert_eq!(loaded, state);

        let _ = std::fs::remove_file(&db_path);
    }
}
