use serde_json::Value;
use std::path::Path;

pub type RunSettings = Value;

const REDACTED_ENV_VALUE: &str = "[redacted]";

pub fn sanitize_run_settings(mut settings: RunSettings) -> RunSettings {
    // Derived from this load attempt only; never persisted.
    if let Some(object) = settings.as_object_mut() {
        object.remove("secretsUnavailable");
    }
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
///
/// If the existing bundle cannot be read, nothing is written or deleted: a `[redacted]`
/// placeholder can't be resolved, but a literal value the user just typed is never silently
/// dropped, so that case is the only one reported back as an error.
fn save_mcp_secrets(settings: &RunSettings, store: &dyn SecretStore) -> Result<(), String> {
    let entered_a_new_secret = settings.get("mcpServers").and_then(Value::as_array).into_iter().flatten()
        .any(|server| server.get("env").and_then(Value::as_str).unwrap_or("").lines().any(|line| {
            let Some((key, value)) = line.split_once('=') else { return false };
            let key = key.trim();
            !key.is_empty() && !value.trim().is_empty() && is_secret_mcp_env(key, value) && value.trim() != REDACTED_ENV_VALUE
        }));
    let previous = match read_mcp_secrets(store) {
        Ok(previous) => previous,
        Err(error) => return if entered_a_new_secret { Err(error) } else { Ok(()) },
    };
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

/// Substitutes real values back in for `[redacted]` placeholders, so the user can see and
/// edit them. Returns whether a needed keychain read failed (an absent entry is not a failure).
fn restore_mcp_secrets(settings: &mut RunSettings, store: &dyn SecretStore) -> bool {
    let Some(servers) = settings.get_mut("mcpServers").and_then(Value::as_array_mut) else { return false };
    let has_placeholder = |server: &Value| {
        server.get("env").and_then(Value::as_str).is_some_and(|env| env.contains(REDACTED_ENV_VALUE))
    };
    if !servers.iter().any(has_placeholder) {
        return false;
    }
    let secrets = match read_mcp_secrets(store) {
        Ok(secrets) => secrets,
        Err(_) => return true,
    };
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
    false
}

/// Moves all profile apiKeys into a single secret-store bundle (removing it when empty),
/// then saves the settings without keys.
///
/// When `secretsUnavailable` is set on `settings` (the load that produced it couldn't read the
/// keychain), an empty apiKey is never trusted as "the user cleared it" — it may just be a key
/// that never loaded. The existing bundle is read and merged with whatever non-empty keys were
/// just entered, instead of being replaced or deleted; if that read also fails, nothing is
/// written, and the only error is one where a newly entered key could not be saved anywhere.
pub fn save_run_settings_with_secrets(
    path: impl AsRef<Path>,
    settings: RunSettings,
    store: &dyn SecretStore,
) -> Result<(), String> {
    let secrets_unavailable = settings.get("secretsUnavailable").and_then(Value::as_bool).unwrap_or(false);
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

    let secret_error = if secrets_unavailable {
        match store.get(PROFILES_BUNDLE_ACCOUNT) {
            Ok(existing) => {
                let mut merged: std::collections::BTreeMap<String, String> = existing
                    .and_then(|raw| serde_json::from_str(&raw).ok())
                    .unwrap_or_default();
                merged.extend(keys.clone());
                if merged.is_empty() {
                    None
                } else {
                    match serde_json::to_string(&merged) {
                        Ok(serialized) => store.set(PROFILES_BUNDLE_ACCOUNT, &serialized).err(),
                        Err(error) => Some(error.to_string()),
                    }
                }
            }
            Err(error) => if keys.is_empty() { None } else { Some(error) },
        }
    } else if keys.is_empty() {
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
///
/// If any needed keychain read fails (the bundle, a legacy per-profile entry, or an MCP secret —
/// an absent entry is not a failure), the returned settings carry `secretsUnavailable: true` so
/// a later save knows not to treat an apiKey that failed to load as the user having cleared it.
/// The legacy migration is skipped when the bundle read itself failed.
pub fn load_run_settings_with_secrets(
    path: impl AsRef<Path>,
    store: &dyn SecretStore,
) -> Result<Option<RunSettings>, String> {
    let Some(mut settings) = load_run_settings_from_path(path).map_err(|error| error.to_string())? else {
        return Ok(None);
    };
    let mut secrets_unavailable = restore_mcp_secrets(&mut settings, store);

    if let Some(profiles) = settings.get_mut("modelProfiles").and_then(Value::as_array_mut) {
        match store.get(PROFILES_BUNDLE_ACCOUNT) {
            Ok(Some(raw)) => {
                if let Ok(keys) = serde_json::from_str::<std::collections::BTreeMap<String, String>>(&raw) {
                    for profile in profiles.iter_mut() {
                        let Some(profile) = profile.as_object_mut() else { continue };
                        let Some(id) = profile.get("id").and_then(Value::as_str) else { continue };
                        if let Some(secret) = keys.get(id) {
                            profile.insert("apiKey".to_string(), Value::String(secret.clone()));
                        }
                    }
                }
            }
            Ok(None) => {
                // Legacy fallback: read per-profile entries once and migrate them into the bundle.
                let mut migrated = std::collections::BTreeMap::<String, String>::new();
                for profile in profiles.iter_mut() {
                    let Some(profile) = profile.as_object_mut() else { continue };
                    let Some(id) = profile.get("id").and_then(Value::as_str).map(str::to_string) else { continue };
                    match store.get(&profile_account(&id)) {
                        Ok(Some(secret)) if !secret.trim().is_empty() => {
                            migrated.insert(id, secret.clone());
                            profile.insert("apiKey".to_string(), Value::String(secret));
                        }
                        Ok(_) => {}
                        Err(_) => secrets_unavailable = true,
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
            }
            Err(_) => secrets_unavailable = true,
        }
    }

    if secrets_unavailable {
        if let Some(object) = settings.as_object_mut() {
            object.insert("secretsUnavailable".to_string(), Value::Bool(true));
        }
    }
    Ok(Some(settings))
}

/// The run states (transcripts) of a workspace, by conversation id.
const RUNS_KEY: &str = "runStateByThread";
/// The last single-value workspace, kept once when it is first split into rows.
const WORKSPACE_BACKUP_KEY: &str = "workspace_state_v1";

fn json_error(error: serde_json::Error) -> rusqlite::Error {
    rusqlite::Error::ToSqlConversionFailure(error.into())
}

/// Collects serialized workspace metadata and only conversations mentioning pasted attachments,
/// avoiding full deserialization/re-serialization of every transcript at startup.
pub fn load_attachment_references_from_path(path: impl AsRef<Path>) -> rusqlite::Result<Option<String>> {
    let connection = open_settings_database(path)?;
    let Some(state_json) = read_json_value(&connection, "workspace_state")? else {
        return Ok(None);
    };
    let mut references = state_json;
    let mut statement = connection.prepare("SELECT value FROM conversations WHERE value LIKE '%paste-%'")?;
    let mut rows = statement.query([])?;
    while let Some(row) = rows.next()? {
        let value: String = row.get(0)?;
        references.push('\n');
        references.push_str(&value);
    }
    Ok(Some(references))
}

pub fn load_workspace_state_from_path(path: impl AsRef<Path>) -> rusqlite::Result<Option<Value>> {
    let mut connection = open_settings_database(path)?;
    // One snapshot, so a save in between cannot mix old and new parts.
    let transaction = connection.transaction()?;
    let Some(state_json) = read_json_value(&transaction, "workspace_state")? else { return Ok(None) };
    let mut state: Value = serde_json::from_str(&state_json).map_err(json_error)?;
    let Some(fields) = state.as_object_mut() else { return Ok(Some(state)) };
    // Older versions kept every transcript inside the workspace value itself.
    if !fields.get(RUNS_KEY).is_some_and(Value::is_object) {
        let mut runs = serde_json::Map::new();
        let mut statement = transaction.prepare("SELECT id, value FROM conversations")?;
        let mut rows = statement.query([])?;
        while let Some(row) = rows.next()? {
            let run: String = row.get(1)?;
            // One damaged conversation must not make all the others unreadable.
            let Ok(run) = serde_json::from_str(&run) else { continue };
            runs.insert(row.get(0)?, run);
        }
        fields.insert(RUNS_KEY.to_string(), Value::Object(runs));
    }
    Ok(Some(state))
}

/// Saves the workspace and only the conversations in `changed`. `thread_ids` lists every
/// conversation that still exists; rows of any other are deleted. All of it or nothing is written.
pub fn save_workspace_state_to_path(
    path: impl AsRef<Path>,
    mut state: Value,
    changed: serde_json::Map<String, Value>,
    thread_ids: &[String],
) -> rusqlite::Result<()> {
    let mut connection = open_settings_database(path)?;
    let transaction = connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    if let Some(fields) = state.as_object_mut() {
        fields.remove(RUNS_KEY);
    }

    if let Some(previous) = read_json_value(&transaction, "workspace_state")? {
        let embedded = serde_json::from_str::<Value>(&previous)
            .is_ok_and(|value| value.get(RUNS_KEY).is_some_and(Value::is_object));
        if embedded {
            transaction.execute(
                "INSERT OR IGNORE INTO app_settings (key, value) VALUES (?1, ?2)",
                (WORKSPACE_BACKUP_KEY, &previous),
            )?;
        }
    }
    save_json_value(&transaction, "workspace_state", state.to_string())?;
    {
        let mut upsert = transaction.prepare(
            "INSERT INTO conversations (id, value) VALUES (?1, ?2)
             ON CONFLICT(id) DO UPDATE SET value = excluded.value",
        )?;
        for (id, run) in &changed {
            upsert.execute((id, run.to_string()))?;
        }
        let kept: std::collections::HashSet<&str> = thread_ids.iter().map(String::as_str).collect();
        let stored = transaction
            .prepare("SELECT id FROM conversations")?
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for id in stored.iter().filter(|id| !kept.contains(id.as_str())) {
            transaction.execute("DELETE FROM conversations WHERE id = ?1", [id])?;
        }
    }
    transaction.commit()
}

fn read_json_value(connection: &rusqlite::Connection, key: &str) -> rusqlite::Result<Option<String>> {
    use rusqlite::OptionalExtension;
    connection
        .query_row("SELECT value FROM app_settings WHERE key = ?1", [key], |row| row.get(0))
        .optional()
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
    connection.busy_timeout(std::time::Duration::from_secs(5))?;
    let _ = connection.pragma_update(None, "journal_mode", "WAL");
    connection.execute_batch(
        "CREATE TABLE IF NOT EXISTS app_settings (
            key TEXT PRIMARY KEY NOT NULL,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        );
        CREATE TABLE IF NOT EXISTS conversations (
            id TEXT PRIMARY KEY NOT NULL,
            value TEXT NOT NULL
        );",
    )?;
    Ok(connection)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default)]
    struct MemoryStore {
        values: std::cell::RefCell<std::collections::HashMap<String, String>>,
        /// Accounts whose `get` reports a keychain read failure instead of their real value.
        failing_reads: std::cell::RefCell<std::collections::HashSet<String>>,
    }

    impl MemoryStore {
        fn fail_reads_for(&self, account: &str) {
            self.failing_reads.borrow_mut().insert(account.to_string());
        }
    }

    impl SecretStore for MemoryStore {
        fn get(&self, account: &str) -> Result<Option<String>, String> {
            if self.failing_reads.borrow().contains(account) {
                return Err("keychain unavailable".to_string());
            }
            Ok(self.values.borrow().get(account).cloned())
        }
        fn set(&self, account: &str, secret: &str) -> Result<(), String> {
            self.values.borrow_mut().insert(account.to_string(), secret.to_string());
            Ok(())
        }
        fn delete(&self, account: &str) -> Result<(), String> {
            self.values.borrow_mut().remove(account);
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
        assert_eq!(store.values.borrow().len(), 1);

        let raw = load_run_settings_from_path(&path).unwrap().unwrap();
        assert_eq!(raw["modelProfiles"][0]["apiKey"], "");
        let loaded = load_run_settings_with_secrets(&path, &store).unwrap().unwrap();
        assert_eq!(loaded["modelProfiles"][0]["apiKey"], "sk-aaa");
        assert_eq!(loaded["modelProfiles"][1]["apiKey"], "sk-bbb");

        // profile b removed, profile a key cleared
        settings["modelProfiles"] = serde_json::json!([{"id": "a", "apiKey": ""}]);
        save_run_settings_with_secrets(&path, settings, &store).unwrap();
        assert!(store.values.borrow().is_empty());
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
        assert_eq!(store.values.borrow().len(), 1);
        assert!(store.values.borrow().contains_key(PROFILES_BUNDLE_ACCOUNT));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_failed_bundle_read_flags_settings_unavailable_and_skips_legacy_migration() {
        let dir = std::env::temp_dir().join(format!("am-secret-fail-bundle-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.db");
        let store = MemoryStore::default();
        // A legacy entry exists, but since the bundle read itself fails, it must not be touched.
        store.set("model-profile:a", "sk-legacy-a").unwrap();
        store.fail_reads_for(PROFILES_BUNDLE_ACCOUNT);
        save_run_settings_to_path(&path, serde_json::json!({
            "modelProfiles": [{"id": "a", "apiKey": ""}]
        })).unwrap();

        let loaded = load_run_settings_with_secrets(&path, &store).unwrap().unwrap();
        assert_eq!(loaded["secretsUnavailable"], true);
        assert_eq!(loaded["modelProfiles"][0]["apiKey"], "");
        assert!(!store.values.borrow().contains_key(PROFILES_BUNDLE_ACCOUNT), "legacy migration must not run");
        assert!(store.values.borrow().contains_key("model-profile:a"), "the legacy entry itself must be left alone");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn an_absent_bundle_is_not_a_failure_and_legacy_migration_still_runs() {
        let dir = std::env::temp_dir().join(format!("am-secret-absent-bundle-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.db");
        let store = MemoryStore::default();
        store.set("model-profile:a", "sk-legacy-a").unwrap();
        save_run_settings_to_path(&path, serde_json::json!({
            "modelProfiles": [{"id": "a", "apiKey": ""}]
        })).unwrap();

        let loaded = load_run_settings_with_secrets(&path, &store).unwrap().unwrap();
        assert!(loaded.get("secretsUnavailable").is_none());
        assert_eq!(loaded["modelProfiles"][0]["apiKey"], "sk-legacy-a");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_failed_legacy_read_flags_unavailable_without_losing_other_profiles_keys() {
        let dir = std::env::temp_dir().join(format!("am-secret-fail-legacy-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.db");
        let store = MemoryStore::default();
        store.set("model-profile:a", "sk-legacy-a").unwrap();
        store.set("model-profile:b", "sk-legacy-b").unwrap();
        store.fail_reads_for("model-profile:a");
        save_run_settings_to_path(&path, serde_json::json!({
            "modelProfiles": [{"id": "a", "apiKey": ""}, {"id": "b", "apiKey": ""}]
        })).unwrap();

        let loaded = load_run_settings_with_secrets(&path, &store).unwrap().unwrap();
        assert_eq!(loaded["secretsUnavailable"], true);
        assert_eq!(loaded["modelProfiles"][0]["apiKey"], "");
        assert_eq!(loaded["modelProfiles"][1]["apiKey"], "sk-legacy-b");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_failed_mcp_secret_read_flags_unavailable_but_leaves_the_env_placeholder() {
        let dir = std::env::temp_dir().join(format!("am-secret-fail-mcp-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.db");
        let store = MemoryStore::default();
        save_run_settings_with_secrets(&path, serde_json::json!({
            "modelProfiles": [],
            "mcpServers": [{"id": "s1", "env": "API_TOKEN=abc"}]
        }), &store).unwrap();
        store.fail_reads_for(MCP_ENV_ACCOUNT);

        let loaded = load_run_settings_with_secrets(&path, &store).unwrap().unwrap();
        assert_eq!(loaded["secretsUnavailable"], true);
        assert_eq!(loaded["mcpServers"][0]["env"], "API_TOKEN=[redacted]");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn saving_with_secrets_unavailable_never_deletes_a_key_it_could_not_read_back() {
        let dir = std::env::temp_dir().join(format!("am-secret-save-unavailable-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.db");
        let store = MemoryStore::default();
        // Profile "a" already has a stored key; it loaded with an empty apiKey only because
        // the bundle read failed, not because the user cleared it.
        store.set(PROFILES_BUNDLE_ACCOUNT, &serde_json::to_string(&serde_json::json!({"a": "sk-existing-a"})).unwrap()).unwrap();

        // Saving settings carrying secretsUnavailable, with "a" empty and a brand-new key for "b".
        save_run_settings_with_secrets(&path, serde_json::json!({
            "secretsUnavailable": true,
            "modelProfiles": [{"id": "a", "apiKey": ""}, {"id": "b", "apiKey": "sk-new-b"}]
        }), &store).unwrap();

        let bundle: std::collections::BTreeMap<String, String> =
            serde_json::from_str(&store.values.borrow()[PROFILES_BUNDLE_ACCOUNT]).unwrap();
        assert_eq!(bundle.get("a"), Some(&"sk-existing-a".to_string()), "a's key must survive despite loading empty");
        assert_eq!(bundle.get("b"), Some(&"sk-new-b".to_string()), "b's newly entered key must be saved");

        // The flag itself is never written to the database.
        let raw = load_run_settings_from_path(&path).unwrap().unwrap();
        assert!(raw.get("secretsUnavailable").is_none());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn saving_with_secrets_unavailable_and_a_failed_bundle_read_writes_nothing_but_errors_only_if_a_key_was_entered() {
        let dir = std::env::temp_dir().join(format!("am-secret-save-double-fail-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.db");
        let store = MemoryStore::default();
        store.fail_reads_for(PROFILES_BUNDLE_ACCOUNT);

        // Nothing newly entered: no error, and settings still save.
        save_run_settings_with_secrets(&path, serde_json::json!({
            "secretsUnavailable": true,
            "modelProfiles": [{"id": "a", "apiKey": ""}],
            "cwd": "/tmp/project"
        }), &store).unwrap();
        assert_eq!(load_run_settings_from_path(&path).unwrap().unwrap()["cwd"], "/tmp/project");
        assert!(!store.values.borrow().contains_key(PROFILES_BUNDLE_ACCOUNT));

        // A newly entered key the backend cannot safely place anywhere must be reported.
        let result = save_run_settings_with_secrets(&path, serde_json::json!({
            "secretsUnavailable": true,
            "modelProfiles": [{"id": "a", "apiKey": "sk-typed-now"}],
            "cwd": "/tmp/project"
        }), &store);
        assert!(result.is_err());
        assert!(!store.values.borrow().contains_key(PROFILES_BUNDLE_ACCOUNT), "still nothing written");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn without_the_flag_clearing_a_key_still_deletes_it() {
        let dir = std::env::temp_dir().join(format!("am-secret-clear-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.db");
        let store = MemoryStore::default();
        save_run_settings_with_secrets(&path, serde_json::json!({
            "modelProfiles": [{"id": "a", "apiKey": "sk-a"}]
        }), &store).unwrap();
        assert!(store.values.borrow().contains_key(PROFILES_BUNDLE_ACCOUNT));

        save_run_settings_with_secrets(&path, serde_json::json!({
            "modelProfiles": [{"id": "a", "apiKey": ""}]
        }), &store).unwrap();
        assert!(!store.values.borrow().contains_key(PROFILES_BUNDLE_ACCOUNT), "clearing without the flag still deletes, as today");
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

    fn workspace_db(name: &str) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!("botyard-{name}-{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        path
    }

    fn runs(value: Value) -> serde_json::Map<String, Value> {
        value.as_object().unwrap().clone()
    }

    #[test]
    fn workspace_saves_only_write_changed_conversations_and_drop_deleted_ones() {
        let path = workspace_db("workspace-rows");
        let ids = |list: &[&str]| list.iter().map(|id| id.to_string()).collect::<Vec<_>>();
        assert_eq!(load_workspace_state_from_path(&path).unwrap(), None);

        let base = serde_json::json!({ "activeThreadId": "a" });
        save_workspace_state_to_path(&path, base.clone(), runs(serde_json::json!({ "a": { "n": 1 }, "b": { "n": 1 }, "c": {} })), &ids(&["a", "b", "c"])).unwrap();
        save_workspace_state_to_path(&path, base, runs(serde_json::json!({ "a": { "n": 2 } })), &ids(&["a", "b"])).unwrap();

        assert_eq!(
            load_workspace_state_from_path(&path).unwrap().unwrap(),
            serde_json::json!({ "activeThreadId": "a", "runStateByThread": { "a": { "n": 2 }, "b": { "n": 1 } } })
        );
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn a_workspace_saved_as_one_value_still_loads_and_is_backed_up_when_split() {
        let path = workspace_db("workspace-legacy");
        let legacy = serde_json::json!({ "activeThreadId": "a", "runStateByThread": { "a": { "text": "旧消息" } } });
        save_json_value(&open_settings_database(&path).unwrap(), "workspace_state", legacy.to_string()).unwrap();
        assert_eq!(load_workspace_state_from_path(&path).unwrap().unwrap(), legacy);

        for text in ["旧消息", "新消息"] {
            save_workspace_state_to_path(&path, serde_json::json!({ "activeThreadId": "a" }),
                runs(serde_json::json!({ "a": { "text": text } })), &["a".to_string()]).unwrap();
        }
        assert_eq!(load_workspace_state_from_path(&path).unwrap().unwrap()["runStateByThread"]["a"]["text"], "新消息");
        let backup = read_json_value(&open_settings_database(&path).unwrap(), WORKSPACE_BACKUP_KEY).unwrap().unwrap();
        assert_eq!(serde_json::from_str::<Value>(&backup).unwrap(), legacy);
        std::fs::remove_file(path).unwrap();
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
