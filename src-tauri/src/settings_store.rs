use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;

pub type RunSettings = Value;

const REDACTED_ENV_VALUE: &str = "[redacted]";
const AUDIT_PAYLOAD_LIMIT: usize = 20_000;

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AuditRecord {
    pub id: String,
    pub run_id: String,
    pub thread_id: String,
    pub event_type: String,
    pub created_at: i64,
    pub payload: Value,
}

pub fn sanitize_run_settings(mut settings: RunSettings) -> RunSettings {
    if let Some(profiles) = settings.get_mut("modelProfiles").and_then(Value::as_array_mut) {
        for profile in profiles {
            if let Some(profile) = profile.as_object_mut() {
                profile.insert("apiKey".to_string(), Value::String(String::new()));
            }
        }
    }
    if let Some(servers) = settings.get_mut("mcpServers").and_then(Value::as_array_mut) {
        for server in servers {
            let Some(server) = server.as_object_mut() else { continue };
            let Some(env) = server.get("env").and_then(Value::as_str) else { continue };
            server.insert("env".to_string(), Value::String(sanitize_mcp_env_for_storage(env)));
        }
    }
    settings
}

fn sanitize_mcp_env_for_storage(env_text: &str) -> String {
    env_text
        .lines()
        .map(|line| {
            let Some(separator_index) = line.find('=') else {
                return line.to_string();
            };
            if separator_index == 0 {
                return line.to_string();
            }
            let key = line[..separator_index].trim();
            let value = &line[separator_index + 1..];
            if key.is_empty() || value.trim().is_empty() || !is_secret_mcp_env(key, value) {
                return line.to_string();
            }
            format!("{key}={REDACTED_ENV_VALUE}")
        })
        .collect::<Vec<_>>()
        .join("\n")
}

const SECRET_KEY_FRAGMENTS: &[&str] = &[
    "TOKEN",
    "SECRET",
    "PASSWORD",
    "CREDENTIAL",
    "AUTHORIZATION",
    "PRIVATE_KEY",
    "PRIVATEKEY",
    "ACCESS_KEY",
    "ACCESSKEY",
    "API_KEY",
    "APIKEY",
];

const SECRET_VALUE_PREFIXES: &[&str] = &["sk-", "sk-ant-", "sk_ant_", "ghp_", "github_pat_"];

// Canonical secret detection — keep in sync with apps/desktop/src/utils/redaction.ts.
fn is_secret_key(key: &str) -> bool {
    let normalized = key.to_ascii_uppercase();
    SECRET_KEY_FRAGMENTS.iter().any(|fragment| normalized.contains(fragment))
        || normalized == "AUTH"
        || normalized.ends_with("_AUTH")
        || normalized == "PASS"
        || normalized.ends_with("_PASS")
}

fn is_secret_value(value: &str) -> bool {
    let trimmed = value.trim();
    SECRET_VALUE_PREFIXES.iter().any(|prefix| trimmed.starts_with(prefix))
        || trimmed.to_ascii_lowercase().contains("bearer ")
}

fn is_secret_mcp_env(key: &str, value: &str) -> bool {
    is_secret_key(key) || is_secret_value(value)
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

/// Where model API keys live. The settings database never stores them.
pub trait SecretStore {
    fn get(&self, account: &str) -> Result<Option<String>, String>;
    fn set(&self, account: &str, secret: &str) -> Result<(), String>;
    fn delete(&self, account: &str) -> Result<(), String>;
}

pub struct KeychainStore;

const KEYCHAIN_SERVICE: &str = "dev.matrixy.codebench";
const PROFILES_BUNDLE_ACCOUNT: &str = "model-profiles";
/// MCP env secrets, as server id → key → value.
const MCP_ENV_ACCOUNT: &str = "mcp-env";

impl KeychainStore {
    fn entry(account: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(KEYCHAIN_SERVICE, account).map_err(|error| error.to_string())
    }
}

impl SecretStore for KeychainStore {
    fn get(&self, account: &str) -> Result<Option<String>, String> {
        match Self::entry(account)?.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    }

    fn set(&self, account: &str, secret: &str) -> Result<(), String> {
        Self::entry(account)?.set_password(secret).map_err(|error| error.to_string())
    }

    fn delete(&self, account: &str) -> Result<(), String> {
        match Self::entry(account)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(error.to_string()),
        }
    }
}

fn profile_account(profile_id: &str) -> String {
    format!("model-profile:{profile_id}")
}

type McpSecrets = std::collections::BTreeMap<String, std::collections::BTreeMap<String, String>>;

fn read_mcp_secrets(store: &dyn SecretStore) -> Result<McpSecrets, String> {
    Ok(store
        .get(MCP_ENV_ACCOUNT)?
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default())
}

/// Rebuilds the MCP secret bundle from what is being saved, so removed servers and keys
/// are forgotten. A `[redacted]` value means "unchanged" and keeps what was stored.
fn save_mcp_secrets(settings: &RunSettings, store: &dyn SecretStore) -> Result<(), String> {
    let previous = read_mcp_secrets(store)?;
    let mut next = McpSecrets::new();
    for server in settings.get("mcpServers").and_then(Value::as_array).into_iter().flatten() {
        let Some(id) = server.get("id").and_then(Value::as_str) else { continue };
        for line in server.get("env").and_then(Value::as_str).unwrap_or("").lines() {
            let Some((key, value)) = line.split_once('=') else { continue };
            let key = key.trim();
            if key.is_empty() || value.trim().is_empty() || !is_secret_mcp_env(key, value) {
                continue;
            }
            let secret = if value.trim() == REDACTED_ENV_VALUE {
                previous.get(id).and_then(|keys| keys.get(key)).cloned()
            } else {
                Some(value.to_string())
            };
            if let Some(secret) = secret {
                next.entry(id.to_string()).or_default().insert(key.to_string(), secret);
            }
        }
    }
    if next.is_empty() {
        return store.delete(MCP_ENV_ACCOUNT);
    }
    let serialized = serde_json::to_string(&next).map_err(|error| error.to_string())?;
    store.set(MCP_ENV_ACCOUNT, &serialized)
}

fn restore_mcp_secrets(settings: &mut RunSettings, store: &dyn SecretStore) {
    let Some(servers) = settings.get_mut("mcpServers").and_then(Value::as_array_mut) else { return };
    let has_placeholder = |server: &Value| {
        server.get("env").and_then(Value::as_str).is_some_and(|env| env.contains(REDACTED_ENV_VALUE))
    };
    if !servers.iter().any(has_placeholder) {
        return;
    }
    let Ok(secrets) = read_mcp_secrets(store) else { return };
    for server in servers {
        let Some(server) = server.as_object_mut() else { continue };
        let Some(keys) = server.get("id").and_then(Value::as_str).and_then(|id| secrets.get(id)) else { continue };
        let Some(env) = server.get("env").and_then(Value::as_str) else { continue };
        let restored = env
            .lines()
            .map(|line| match line.split_once('=') {
                Some((key, value)) if value.trim() == REDACTED_ENV_VALUE => match keys.get(key.trim()) {
                    Some(secret) => format!("{}={secret}", key.trim()),
                    None => line.to_string(),
                },
                _ => line.to_string(),
            })
            .collect::<Vec<_>>()
            .join("\n");
        server.insert("env".to_string(), Value::String(restored));
    }
}

/// Moves all profile apiKeys into a single secret-store bundle (removing it when empty),
/// then saves the settings without keys.
pub fn save_run_settings_with_secrets(
    path: impl AsRef<Path>,
    settings: RunSettings,
    store: &dyn SecretStore,
) -> Result<(), String> {
    let mut keys = std::collections::BTreeMap::<String, String>::new();
    if let Some(profiles) = settings.get("modelProfiles").and_then(Value::as_array) {
        for profile in profiles {
            let Some(id) = profile.get("id").and_then(Value::as_str) else { continue };
            let key = profile.get("apiKey").and_then(Value::as_str).unwrap_or("").trim();
            if !key.is_empty() {
                keys.insert(id.to_string(), key.to_string());
            }
        }
    }

    let secret_error = if keys.is_empty() {
        // Also drop any legacy per-profile entries so the load-time fallback cannot revive them.
        let mut error = store.delete(PROFILES_BUNDLE_ACCOUNT).err();
        if let Some(profiles) = settings.get("modelProfiles").and_then(Value::as_array) {
            for id in profiles.iter().filter_map(|p| p.get("id").and_then(Value::as_str)) {
                if let Err(e) = store.delete(&profile_account(id)) {
                    error = Some(e);
                }
            }
        }
        error
    } else {
        match serde_json::to_string(&keys) {
            Ok(serialized) => store.set(PROFILES_BUNDLE_ACCOUNT, &serialized).err(),
            Err(error) => Some(error.to_string()),
        }
    };

    let mcp_error = save_mcp_secrets(&settings, store).err();

    save_run_settings_to_path(path, settings).map_err(|error| error.to_string())?;
    match secret_error.or(mcp_error) {
        Some(error) => Err(format!("API 密钥写入钥匙串失败: {error}")),
        None => Ok(()),
    }
}

/// Loads settings and fills each profile's apiKey back in from the single secret-store bundle.
/// On first run after upgrade, migrates legacy per-profile entries into the bundle.
pub fn load_run_settings_with_secrets(
    path: impl AsRef<Path>,
    store: &dyn SecretStore,
) -> Result<Option<RunSettings>, String> {
    let Some(mut settings) = load_run_settings_from_path(path).map_err(|error| error.to_string())? else {
        return Ok(None);
    };
    restore_mcp_secrets(&mut settings, store);
    let Some(profiles) = settings.get_mut("modelProfiles").and_then(Value::as_array_mut) else {
        return Ok(Some(settings));
    };

    if let Ok(Some(raw)) = store.get(PROFILES_BUNDLE_ACCOUNT) {
        if let Ok(keys) = serde_json::from_str::<std::collections::BTreeMap<String, String>>(&raw) {
            for profile in profiles.iter_mut() {
                let Some(profile) = profile.as_object_mut() else { continue };
                let Some(id) = profile.get("id").and_then(Value::as_str) else { continue };
                if let Some(secret) = keys.get(id) {
                    profile.insert("apiKey".to_string(), Value::String(secret.clone()));
                }
            }
            return Ok(Some(settings));
        }
    }

    // Legacy fallback: read per-profile entries once and migrate them into the single bundle.
    let mut migrated = std::collections::BTreeMap::<String, String>::new();
    for profile in profiles.iter_mut() {
        let Some(profile) = profile.as_object_mut() else { continue };
        let Some(id) = profile.get("id").and_then(Value::as_str).map(str::to_string) else { continue };
        if let Ok(Some(secret)) = store.get(&profile_account(&id)) {
            if !secret.trim().is_empty() {
                migrated.insert(id, secret.clone());
                profile.insert("apiKey".to_string(), Value::String(secret));
            }
        }
    }
    if !migrated.is_empty() {
        if let Ok(serialized) = serde_json::to_string(&migrated) {
            if store.set(PROFILES_BUNDLE_ACCOUNT, &serialized).is_ok() {
                for id in migrated.keys() {
                    let _ = store.delete(&profile_account(id));
                }
            }
        }
    }
    Ok(Some(settings))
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

pub fn append_audit_record_to_path(path: impl AsRef<Path>, mut record: AuditRecord) -> rusqlite::Result<()> {
    let connection = open_settings_database(path)?;
    redact_audit_payload(&mut record.payload, "");
    bound_audit_payload(&mut record.payload);
    let payload_json = serde_json::to_string(&record.payload)
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(error.into()))?;

    connection.execute(
        "INSERT OR REPLACE INTO audit_records
         (id, run_id, thread_id, event_type, created_at, payload)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        (
            record.id,
            record.run_id,
            record.thread_id,
            record.event_type,
            record.created_at,
            payload_json,
        ),
    )?;

    Ok(())
}

pub fn load_audit_records_from_path(
    path: impl AsRef<Path>,
    thread_id: Option<&str>,
    run_id: Option<&str>,
    limit: Option<u32>,
) -> rusqlite::Result<Vec<AuditRecord>> {
    let connection = open_settings_database(path)?;
    let limit = limit.unwrap_or(200).clamp(1, 1000);
    let mut records = Vec::new();

    let query = match (thread_id, run_id) {
        (Some(_), Some(_)) => "SELECT id, run_id, thread_id, event_type, created_at, payload FROM audit_records WHERE thread_id = ?1 AND run_id = ?2 ORDER BY created_at DESC LIMIT ?3",
        (Some(_), None) => "SELECT id, run_id, thread_id, event_type, created_at, payload FROM audit_records WHERE thread_id = ?1 ORDER BY created_at DESC LIMIT ?2",
        (None, Some(_)) => "SELECT id, run_id, thread_id, event_type, created_at, payload FROM audit_records WHERE run_id = ?1 ORDER BY created_at DESC LIMIT ?2",
        (None, None) => "SELECT id, run_id, thread_id, event_type, created_at, payload FROM audit_records ORDER BY created_at DESC LIMIT ?1",
    };

    match (thread_id, run_id) {
        (Some(thread_id), Some(run_id)) => {
            let mut statement = connection.prepare(query)?;
            let rows = statement.query_map((thread_id, run_id, limit), audit_record_from_row)?;
            for row in rows {
                records.push(row?);
            }
        }
        (Some(thread_id), None) => {
            let mut statement = connection.prepare(query)?;
            let rows = statement.query_map((thread_id, limit), audit_record_from_row)?;
            for row in rows {
                records.push(row?);
            }
        }
        (None, Some(run_id)) => {
            let mut statement = connection.prepare(query)?;
            let rows = statement.query_map((run_id, limit), audit_record_from_row)?;
            for row in rows {
                records.push(row?);
            }
        }
        (None, None) => {
            let mut statement = connection.prepare(query)?;
            let rows = statement.query_map((limit,), audit_record_from_row)?;
            for row in rows {
                records.push(row?);
            }
        }
    }

    Ok(records)
}

pub fn clear_audit_records_from_path(path: impl AsRef<Path>, before: Option<i64>) -> rusqlite::Result<usize> {
    let connection = open_settings_database(path)?;
    if let Some(before) = before {
        connection.execute("DELETE FROM audit_records WHERE created_at < ?1", (before,))
    } else {
        connection.execute("DELETE FROM audit_records", [])
    }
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

fn audit_record_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<AuditRecord> {
    let payload_json: String = row.get(5)?;
    let payload = serde_json::from_str(&payload_json)
        .map_err(|error| rusqlite::Error::FromSqlConversionFailure(5, rusqlite::types::Type::Text, error.into()))?;
    Ok(AuditRecord {
        id: row.get(0)?,
        run_id: row.get(1)?,
        thread_id: row.get(2)?,
        event_type: row.get(3)?,
        created_at: row.get(4)?,
        payload,
    })
}

fn redact_audit_payload(value: &mut Value, key_hint: &str) {
    match value {
        Value::String(text) => {
            if is_secret_audit_field(key_hint) || is_secret_audit_string(text) {
                *text = REDACTED_ENV_VALUE.to_string();
            }
        }
        Value::Array(items) => {
            for item in items {
                redact_audit_payload(item, key_hint);
            }
        }
        Value::Object(map) => {
            for (key, field) in map {
                redact_audit_payload(field, key);
            }
        }
        Value::Null | Value::Bool(_) | Value::Number(_) => {}
    }
}

fn bound_audit_payload(value: &mut Value) {
    let Ok(serialized) = serde_json::to_string(value) else {
        *value = serde_json::json!({ "serializationError": true });
        return;
    };
    if serialized.len() <= AUDIT_PAYLOAD_LIMIT {
        return;
    }
    let preview: String = serialized.chars().take(AUDIT_PAYLOAD_LIMIT).collect();
    *value = serde_json::json!({
        "truncated": true,
        "preview": preview,
    });
}

fn is_secret_audit_field(key: &str) -> bool {
    is_secret_key(key)
}

fn is_secret_audit_string(value: &str) -> bool {
    is_secret_value(value)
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
        );
        CREATE TABLE IF NOT EXISTS audit_records (
            id TEXT PRIMARY KEY NOT NULL,
            run_id TEXT NOT NULL,
            thread_id TEXT NOT NULL,
            event_type TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            payload TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_audit_records_thread_created
            ON audit_records(thread_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_audit_records_run_created
            ON audit_records(run_id, created_at DESC);",
    )?;
    Ok(connection)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default)]
    struct MemoryStore(std::cell::RefCell<std::collections::HashMap<String, String>>);

    impl SecretStore for MemoryStore {
        fn get(&self, account: &str) -> Result<Option<String>, String> {
            Ok(self.0.borrow().get(account).cloned())
        }
        fn set(&self, account: &str, secret: &str) -> Result<(), String> {
            self.0.borrow_mut().insert(account.to_string(), secret.to_string());
            Ok(())
        }
        fn delete(&self, account: &str) -> Result<(), String> {
            self.0.borrow_mut().remove(account);
            Ok(())
        }
    }

    #[test]
    fn api_keys_go_to_secret_store_not_database() {
        let dir = std::env::temp_dir().join(format!("am-secret-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.db");
        let store = MemoryStore::default();
        let mut settings = serde_json::json!({
            "modelProfiles": [
                {"id": "a", "apiKey": "sk-aaa"},
                {"id": "b", "apiKey": "sk-bbb"}
            ]
        });
        save_run_settings_with_secrets(&path, settings.clone(), &store).unwrap();
        assert_eq!(store.0.borrow().len(), 1);

        let raw = load_run_settings_from_path(&path).unwrap().unwrap();
        assert_eq!(raw["modelProfiles"][0]["apiKey"], "");
        let loaded = load_run_settings_with_secrets(&path, &store).unwrap().unwrap();
        assert_eq!(loaded["modelProfiles"][0]["apiKey"], "sk-aaa");
        assert_eq!(loaded["modelProfiles"][1]["apiKey"], "sk-bbb");

        // profile b removed, profile a key cleared
        settings["modelProfiles"] = serde_json::json!([{"id": "a", "apiKey": ""}]);
        save_run_settings_with_secrets(&path, settings, &store).unwrap();
        assert!(store.0.borrow().is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn migrates_legacy_per_profile_secrets_into_single_bundle_entry() {
        let dir = std::env::temp_dir().join(format!("am-secret-migrate-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.db");
        let store = MemoryStore::default();
        store.set("model-profile:a", "sk-legacy-a").unwrap();
        store.set("model-profile:b", "sk-legacy-b").unwrap();
        save_run_settings_to_path(&path, serde_json::json!({
            "modelProfiles": [
                {"id": "a", "apiKey": ""},
                {"id": "b", "apiKey": ""}
            ]
        })).unwrap();

        let loaded = load_run_settings_with_secrets(&path, &store).unwrap().unwrap();
        assert_eq!(loaded["modelProfiles"][0]["apiKey"], "sk-legacy-a");
        assert_eq!(loaded["modelProfiles"][1]["apiKey"], "sk-legacy-b");
        assert_eq!(store.0.borrow().len(), 1);
        assert!(store.0.borrow().contains_key(PROFILES_BUNDLE_ACCOUNT));
        std::fs::remove_dir_all(&dir).ok();
    }

    fn sample_settings() -> RunSettings {
        serde_json::json!({
            "activeModelProfileId": "profile-company",
            "modelProfiles": [{
                "id": "profile-company",
                "name": "Company Gateway",
                "model": "deepseek-v4-pro",
                "fallbackModel": "claude-fallback",
                "baseUrl": "https://gateway.example.test",
                "apiKey": "sk-should-not-persist"
            }],
            "appearance": {
                "theme": "dark",
                "accentColor": "blue",
                "fontSize": "normal",
                "compactMode": true
            },
            "mcpServers": [{
                "id": "mcp-filesystem",
                "name": "Filesystem",
                "command": "npx -y @modelcontextprotocol/server-filesystem",
                "env": "ROOT=/Users/dev",
                "enabled": true
            }],
            "cwd": "/Users/dev/project",
            "maxTurns": 7,
            "permissionMode": "acceptEdits",
            "allowedTools": "Read, Edit",
            "disallowedTools": "Bash",
            "systemPrompt": "Be concise."
        })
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

        assert_eq!(loaded["modelProfiles"][0]["name"], "Company Gateway");
        assert_eq!(loaded["modelProfiles"][0]["model"], "deepseek-v4-pro");
        assert_eq!(loaded["modelProfiles"][0]["apiKey"], "");
        assert_eq!(loaded["appearance"]["theme"], "dark");
        assert_eq!(loaded["appearance"]["accentColor"], "blue");
        assert_eq!(loaded["mcpServers"][0]["name"], "Filesystem");
        assert!(!raw_db.contains("sk-should-not-persist"));

        let _ = std::fs::remove_file(&db_path);
    }

    #[test]
    fn sqlite_store_redacts_mcp_env_secrets_and_preserves_unknown_settings() {
        let db_path = std::env::temp_dir().join(format!(
            "codebench-settings-generic-{}.sqlite",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&db_path);
        let settings = serde_json::json!({
            "activeModelProfileId": "profile-company",
            "modelProfiles": [{
                "id": "profile-company",
                "name": "Company Gateway",
                "model": "claude-sonnet-4-5",
                "fallbackModel": "",
                "baseUrl": "",
                "apiKey": "sk-should-not-persist"
            }],
            "mcpServers": [{
                "id": "mcp-github",
                "name": "GitHub",
                "command": "npx",
                "env": "ROOT=/Users/dev\nGITHUB_TOKEN=ghp_secret\nSESSION=sk-session-secret",
                "enabled": true
            }],
            "managedSettingsJson": "{\"sandbox\":{\"enabled\":true}}",
            "taskBudgetTotal": "12000"
        });

        save_run_settings_to_path(&db_path, settings).expect("settings should save");
        let loaded = load_run_settings_from_path(&db_path)
            .expect("settings should load")
            .expect("settings should exist");
        let raw_db = std::fs::read(&db_path).expect("database should exist");
        let raw_db = String::from_utf8_lossy(&raw_db);

        assert_eq!(loaded["modelProfiles"][0]["apiKey"], "");
        assert_eq!(loaded["mcpServers"][0]["env"], "ROOT=/Users/dev\nGITHUB_TOKEN=[redacted]\nSESSION=[redacted]");
        assert_eq!(loaded["managedSettingsJson"], "{\"sandbox\":{\"enabled\":true}}");
        assert_eq!(loaded["taskBudgetTotal"], "12000");
        assert!(!raw_db.contains("sk-should-not-persist"));
        assert!(!raw_db.contains("ghp_secret"));
        assert!(!raw_db.contains("sk-session-secret"));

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
                "path": "/Users/dev/demo-app",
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

    #[test]
    fn sqlite_store_appends_queries_and_clears_audit_records() {
        let db_path = std::env::temp_dir().join(format!(
            "codebench-audit-{}.sqlite",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&db_path);

        append_audit_record_to_path(&db_path, AuditRecord {
            id: "audit-1".to_string(),
            run_id: "run-1".to_string(),
            thread_id: "thread-1".to_string(),
            event_type: "tool_start".to_string(),
            created_at: 10,
            payload: serde_json::json!({ "type": "tool_start", "name": "Edit", "apiKey": "sk-secret" }),
        }).expect("audit record should append");
        append_audit_record_to_path(&db_path, AuditRecord {
            id: "audit-2".to_string(),
            run_id: "run-2".to_string(),
            thread_id: "thread-2".to_string(),
            event_type: "result".to_string(),
            created_at: 20,
            payload: serde_json::json!({ "type": "result", "subtype": "success" }),
        }).expect("audit record should append");

        let records = load_audit_records_from_path(&db_path, Some("thread-1"), None, Some(100))
            .expect("audit records should load");
        let raw_db = std::fs::read(&db_path).expect("database should exist");
        let raw_db = String::from_utf8_lossy(&raw_db);

        assert_eq!(records.len(), 1);
        assert_eq!(records[0].id, "audit-1");
        assert_eq!(records[0].payload["apiKey"], "[redacted]");
        assert!(!raw_db.contains("sk-secret"));

        let cleared = clear_audit_records_from_path(&db_path, Some(15)).expect("old audit records should clear");
        let remaining = load_audit_records_from_path(&db_path, None, None, Some(100))
            .expect("remaining audit records should load");

        assert_eq!(cleared, 1);
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].id, "audit-2");

        let _ = std::fs::remove_file(&db_path);
    }

    #[test]
    fn mcp_env_secrets_live_in_the_secret_store_and_come_back_on_load() {
        let dir = std::env::temp_dir().join(format!("am-mcp-env-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.db");
        let store = MemoryStore::default();
        let settings = |env: &str| serde_json::json!({ "modelProfiles": [], "mcpServers": [{ "id": "s1", "env": env }] });

        save_run_settings_with_secrets(&path, settings("API_TOKEN=abc\nGH_SECRET=xyz\nROOT=/tmp"), &store).unwrap();
        let raw = load_run_settings_from_path(&path).unwrap().unwrap();
        assert_eq!(raw["mcpServers"][0]["env"], "API_TOKEN=[redacted]\nGH_SECRET=[redacted]\nROOT=/tmp");
        assert!(store.get(MCP_ENV_ACCOUNT).unwrap().unwrap().contains("abc"));
        let loaded = load_run_settings_with_secrets(&path, &store).unwrap().unwrap();
        assert_eq!(loaded["mcpServers"][0]["env"], "API_TOKEN=abc\nGH_SECRET=xyz\nROOT=/tmp");

        // Saving the placeholder keeps the stored secret; a removed key is forgotten.
        save_run_settings_with_secrets(&path, settings("API_TOKEN=[redacted]"), &store).unwrap();
        let bundle = store.get(MCP_ENV_ACCOUNT).unwrap().unwrap();
        assert!(bundle.contains("abc") && !bundle.contains("xyz"));

        // A key the store never had stays as the placeholder.
        save_run_settings_with_secrets(&path, settings("API_TOKEN=[redacted]\nNEW_TOKEN=[redacted]"), &store).unwrap();
        let loaded = load_run_settings_with_secrets(&path, &store).unwrap().unwrap();
        assert_eq!(loaded["mcpServers"][0]["env"], "API_TOKEN=abc\nNEW_TOKEN=[redacted]");

        save_run_settings_with_secrets(&path, serde_json::json!({ "modelProfiles": [], "mcpServers": [] }), &store).unwrap();
        assert!(store.get(MCP_ENV_ACCOUNT).unwrap().is_none());
        std::fs::remove_dir_all(&dir).ok();
    }
}
