mod agent_cli;

#[tauri::command]
async fn save_chat_export(app: tauri::AppHandle, request: tauri::ipc::Request<'_>) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    let extension = request.headers().get("x-ext")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_string();
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("导出内容缺失".into());
    };
    if !matches!(extension.as_str(), "json" | "md" | "html" | "pdf") {
        return Err("不支持的导出格式".into());
    }
    let Some(file) = app.dialog().file()
        .add_filter(extension.to_uppercase(), &[&extension])
        .set_file_name(format!("聊天记录.{extension}"))
        .blocking_save_file() else {
            return Ok(false);
        };
    let path = file.into_path().map_err(|e| e.to_string())?;
    if path.extension().and_then(|ext| ext.to_str()) != Some(extension.as_str()) {
        return Err(format!("请使用 .{extension} 扩展名"));
    }
    std::fs::write(path, data).map_err(|e| e.to_string())?;
    Ok(true)
}

mod notifications;
mod bots;
mod checkpoint;
mod team_git;
mod team_checks;
mod settings_store;

use settings_store::{
    append_audit_record_to_path, clear_audit_records_from_path, load_audit_records_from_path,
    load_run_settings_with_secrets, load_workspace_state_from_path,
    save_run_settings_with_secrets, save_workspace_state_to_path, AuditRecord, KeychainStore,
    RunSettings,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::hash::{Hash, Hasher};
use std::path::{Component, Path, PathBuf};
use tauri::Manager;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum ChangedFileStatus {
    Unstaged,
    Staged,
    Mixed,
    Untracked,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct ChangedFile {
    path: String,
    plus: u32,
    minus: u32,
    status: ChangedFileStatus,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct GitFilePatch {
    sections: Vec<GitFilePatchSection>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct GitFilePatchSection {
    title: String,
    patch: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct TaskWorktree {
    cwd: String,
    branch: String,
}

#[derive(Debug, Clone, Deserialize)]
struct RestoreFile {
    path: String,
}

/// Settings, workspace state and audit log live in `~/.agentmatrix/settings.db`.
/// A database left in the old app-data directory is copied over once (the old file stays as a backup).
fn settings_db_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let legacy_dir = app.path().app_data_dir().map_err(|error| error.to_string())?;
    resolve_settings_db(&home.join(".agentmatrix"), &legacy_dir)
}

fn curl_quote(value: &str) -> Result<String, String> {
    if value.chars().any(|c| c.is_control()) {
        return Err("地址或 Key 含有非法字符".to_string());
    }
    Ok(value.replace('\\', "\\\\").replace('"', "\\\""))
}

/// Candidate model-list URLs for an Anthropic-compatible endpoint.
fn model_list_urls(base_url: &str) -> Vec<String> {
    let base = base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return vec!["https://api.anthropic.com/v1/models?limit=1000".to_string()];
    }
    let mut urls = vec![format!("{base}/v1/models?limit=1000")];
    if let Some(root) = base.strip_suffix("/anthropic") {
        urls.push(format!("{root}/models"));
        urls.push(format!("{root}/v1/models"));
    }
    urls
}

fn parse_model_ids(body: &str) -> Option<Vec<String>> {
    let value: serde_json::Value = serde_json::from_str(body).ok()?;
    let items = value.get("data")?.as_array()?;
    let mut ids: Vec<String> = items.iter().filter_map(|item| item.get("id")?.as_str().map(str::to_string)).collect();
    ids.sort();
    ids.dedup();
    if ids.is_empty() { None } else { Some(ids) }
}

/// Lists the models an endpoint offers. Uses the system curl (system trust store, key passed on stdin, not argv).
#[tauri::command]
fn list_models(base_url: String, api_key: String) -> Result<Vec<String>, String> {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let key = api_key.trim();
    if key.is_empty() {
        return Err("请先填写 API Key".to_string());
    }
    let mut last_error = "该端点没有返回模型列表".to_string();
    for url in model_list_urls(&base_url) {
        let config = format!(
            "url = \"{}\"\nheader = \"x-api-key: {key}\"\nheader = \"authorization: Bearer {key}\"\nheader = \"anthropic-version: 2023-06-01\"\n",
            curl_quote(&url)?,
            key = curl_quote(key)?
        );
        let mut child = Command::new("/usr/bin/curl")
            .args(["-sS", "-m", "15", "-w", "\n%{http_code}", "-K", "-"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| error.to_string())?;
        child.stdin.take().ok_or("无法启动 curl")?.write_all(config.as_bytes()).map_err(|error| error.to_string())?;
        let output = child.wait_with_output().map_err(|error| error.to_string())?;
        if !output.status.success() {
            last_error = String::from_utf8_lossy(&output.stderr).trim().to_string();
            continue;
        }
        let text = String::from_utf8_lossy(&output.stdout).to_string();
        let (body, status) = text.rsplit_once('\n').unwrap_or((text.as_str(), ""));
        if let Some(ids) = parse_model_ids(body) {
            return Ok(ids);
        }
        last_error = format!("{url} 返回 HTTP {status}");
    }
    Err(last_error)
}

/// Pasted images are stored under `~/.agentmatrix/attachments/` and handed to the agent as file references.
#[tauri::command]
fn save_attachment(app: tauri::AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let ext = request
        .headers()
        .get("x-ext")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("png")
        .to_ascii_lowercase();
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes,
        _ => return Err("附件内容缺失".to_string()),
    };
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    write_attachment(&home.join(".agentmatrix").join("attachments"), &ext, bytes)
}

fn write_attachment(dir: &Path, ext: &str, bytes: &[u8]) -> Result<String, String> {
    if !(1..=5).contains(&ext.len()) || !ext.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("不支持的附件类型".to_string());
    }
    if bytes.is_empty() || bytes.len() > 20 * 1024 * 1024 {
        return Err("附件为空或超过 20MB".to_string());
    }
    std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let path = dir.join(format!("paste-{nanos}.{ext}"));
    std::fs::write(&path, bytes).map_err(|error| error.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

const ATTACHMENT_MAX_AGE: std::time::Duration = std::time::Duration::from_secs(30 * 24 * 60 * 60);

/// Deletes pasted attachments older than `max_age` that no saved conversation mentions.
/// `referenced` is the serialized workspace state: transcripts, drafts, queued prompts and
/// attachment lists all keep the file path, so a file name found anywhere in it is in use.
fn prune_attachments(dir: &Path, referenced: &str, max_age: std::time::Duration, now: std::time::SystemTime) -> usize {
    let Ok(entries) = std::fs::read_dir(dir) else { return 0 };
    let mut removed = 0;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        // Only files this app wrote; never touch anything else a user dropped in the folder.
        if !name.starts_with("paste-") || referenced.contains(&name) {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() {
            continue;
        }
        let old = meta
            .modified()
            .ok()
            .and_then(|modified| now.duration_since(modified).ok())
            .is_some_and(|age| age > max_age);
        if old && std::fs::remove_file(entry.path()).is_ok() {
            removed += 1;
        }
    }
    removed
}

/// Startup housekeeping. If the workspace state cannot be read nothing is deleted: without it
/// there is no way to tell which attachments are still referenced.
fn prune_unused_attachments(app: &tauri::AppHandle) {
    let Ok(home) = app.path().home_dir() else { return };
    let Ok(db) = settings_db_path(app) else { return };
    let Ok(Some(state)) = load_workspace_state_from_path(&db) else { return };
    prune_attachments(
        &home.join(".agentmatrix").join("attachments"),
        &state.to_string(),
        ATTACHMENT_MAX_AGE,
        std::time::SystemTime::now(),
    );
}

fn resolve_settings_db(root: &Path, legacy_dir: &Path) -> Result<std::path::PathBuf, String> {
    std::fs::create_dir_all(root).map_err(|error| error.to_string())?;
    let target = root.join("settings.db");
    let legacy = legacy_dir.join("settings.db");
    if !target.exists() && legacy.is_file() {
        for suffix in ["", "-wal", "-shm"] {
            let from = legacy_dir.join(format!("settings.db{suffix}"));
            if from.is_file() {
                std::fs::copy(&from, root.join(format!("settings.db{suffix}"))).map_err(|error| error.to_string())?;
            }
        }
    }
    Ok(target)
}

#[tauri::command]
fn load_run_settings(app: tauri::AppHandle) -> Result<Option<RunSettings>, String> {
    load_run_settings_with_secrets(settings_db_path(&app)?, &KeychainStore)
}

#[tauri::command]
fn save_run_settings(app: tauri::AppHandle, settings: RunSettings) -> Result<(), String> {
    save_run_settings_with_secrets(settings_db_path(&app)?, settings, &KeychainStore)
}

#[tauri::command]
fn load_workspace_state(app: tauri::AppHandle) -> Result<Option<serde_json::Value>, String> {
    load_workspace_state_from_path(settings_db_path(&app)?).map_err(|error| error.to_string())
}

#[tauri::command]
fn save_workspace_state(app: tauri::AppHandle, state: serde_json::Value) -> Result<(), String> {
    save_workspace_state_to_path(settings_db_path(&app)?, state).map_err(|error| error.to_string())
}

#[tauri::command]
fn append_audit_record(app: tauri::AppHandle, record: AuditRecord) -> Result<(), String> {
    append_audit_record_to_path(settings_db_path(&app)?, record).map_err(|error| error.to_string())
}

#[tauri::command]
fn load_audit_records(
    app: tauri::AppHandle,
    thread_id: Option<String>,
    run_id: Option<String>,
    limit: Option<u32>,
) -> Result<Vec<AuditRecord>, String> {
    load_audit_records_from_path(
        settings_db_path(&app)?,
        thread_id.as_deref(),
        run_id.as_deref(),
        limit,
    ).map_err(|error| error.to_string())
}

#[tauri::command]
fn clear_audit_records(app: tauri::AppHandle, before: Option<i64>) -> Result<usize, String> {
    clear_audit_records_from_path(settings_db_path(&app)?, before).map_err(|error| error.to_string())
}

#[tauri::command]
fn load_git_diff_summary(cwd: String) -> Result<Vec<ChangedFile>, String> {
    let repository = git_repository_root(&cwd)?;
    // NUL-separated output keeps paths as they are on disk; a rename is listed as its two paths.
    let lines = |args: &[&str]| run_git(&repository, args).map(|out| out.replace('\0', "\n"));
    let unstaged = parse_git_numstat_with_status(
        &lines(&["diff", "--numstat", "--no-renames", "-z"])?,
        ChangedFileStatus::Unstaged,
    );
    let staged = parse_git_numstat_with_status(
        &lines(&["diff", "--cached", "--numstat", "--no-renames", "-z"])?,
        ChangedFileStatus::Staged,
    );
    let untracked =
        parse_git_untracked_files(&lines(&["ls-files", "--others", "--exclude-standard", "-z"])?);

    Ok(merge_git_diff_summaries(unstaged, staged, untracked))
}

/// A fingerprint per changed path, so two readings show what a turn touched.
/// Only plumbing and metadata: nothing is written to the repository and no file is read.
#[tauri::command]
fn load_git_change_marks(cwd: String) -> Result<BTreeMap<String, String>, String> {
    let repository = git_repository_root(&cwd)?;
    let run = |args: &[&str]| run_git(&repository, args);
    let mut paths = String::new();
    paths += &run(&["diff-files", "--name-only", "-z"])?;
    paths += &run(&["diff", "--cached", "--name-only", "--no-renames", "-z"])?;
    paths += &run(&["ls-files", "--others", "--exclude-standard", "-z"])?;
    let index = run(&["ls-files", "--stage", "-z"])?;
    // Each entry is "<mode> <blob> <stage>\t<path>".
    let blobs: BTreeMap<&str, &str> = index
        .split('\0')
        .filter_map(|entry| {
            let (info, path) = entry.split_once('\t')?;
            Some((path, info.split(' ').nth(1)?))
        })
        .collect();

    Ok(paths
        .split('\0')
        .filter(|path| !path.is_empty())
        .map(|path| {
            let mark = match std::fs::symlink_metadata(repository.join(path)) {
                Ok(metadata) => {
                    let modified = metadata
                        .modified()
                        .ok()
                        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                        .map_or(0, |since| since.as_nanos());
                    let blob = blobs.get(path).copied().unwrap_or("-");
                    format!("{blob}:{}:{modified}", metadata.len())
                }
                Err(_) => "deleted".to_string(),
            };
            (path.to_string(), mark)
        })
        .collect())
}

#[tauri::command]
fn load_git_file_patch(
    cwd: String,
    path: String,
    status: ChangedFileStatus,
) -> Result<GitFilePatch, String> {
    let repository = git_repository_root(&cwd)?;
    build_git_file_patch(&repository, &path, status).map(|sections| GitFilePatch { sections })
}

#[tauri::command]
fn create_task_worktree(
    app: tauri::AppHandle,
    cwd: String,
    task_id: String,
) -> Result<TaskWorktree, String> {
    let repository = git_repository_root(&cwd)?;
    let branch = task_branch_name(&task_id);
    let task_name = branch.trim_start_matches("codebench/task-");
    let worktree_path = task_worktrees_root(&app)?
        .join(repository_workspace_key(&repository))
        .join(task_name);

    if worktree_path.exists() {
        return Err(format!("Task worktree already exists at {}", worktree_path.display()));
    }
    let parent = worktree_path.parent().ok_or("Task worktree path has no parent")?;
    std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    run_git_args(
        &repository,
        &[
            "worktree".to_string(),
            "add".to_string(),
            "-b".to_string(),
            branch.clone(),
            worktree_path.to_string_lossy().into_owned(),
        ],
    )?;

    Ok(TaskWorktree {
        cwd: worktree_path.to_string_lossy().into_owned(),
        branch,
    })
}

#[tauri::command]
fn restore_git_changes(
    app: tauri::AppHandle,
    cwd: String,
    files: Vec<RestoreFile>,
) -> Result<(), String> {
    ensure_isolated_task_worktree(&task_worktrees_root(&app)?, &cwd)?;
    let repository = git_repository_root(&cwd)?;
    let mut tracked_paths = Vec::new();
    let mut untracked_paths = Vec::new();
    for file in files {
        validate_git_relative_path(&file.path)?;
        if git_path_is_tracked(&repository, &file.path)? {
            tracked_paths.push(file.path);
        } else {
            untracked_paths.push(file.path);
        }
    }

    if !untracked_paths.is_empty() {
        run_git_args(&repository, &git_clean_args(true, &untracked_paths))?;
    }
    if !tracked_paths.is_empty() {
        run_git_args(&repository, &git_restore_args(&tracked_paths))?;
    }
    if !untracked_paths.is_empty() {
        run_git_args(&repository, &git_clean_args(false, &untracked_paths))?;
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DirEntry {
    name: String,
    is_dir: bool,
    size: u64,
}

#[tauri::command]
fn list_directory(cwd: String, path: String) -> Result<Vec<DirEntry>, String> {
    let full_path = resolve_existing_workspace_path(&cwd, &path)?;
    let mut entries = Vec::new();

    let read_dir = std::fs::read_dir(&full_path).map_err(|error| {
        format!("Failed to read directory {}: {}", full_path.display(), error)
    })?;

    for entry in read_dir {
        let entry = entry.map_err(|error| error.to_string())?;
        let file_type = entry.file_type().map_err(|error| error.to_string())?;
        let metadata = entry.metadata().map_err(|error| error.to_string())?;

        let name = entry.file_name().to_string_lossy().into_owned();

        if name.starts_with('.') && name != ".env" && name != ".gitignore" {
            continue;
        }

        entries.push(DirEntry {
            name,
            is_dir: file_type.is_dir(),
            size: metadata.len(),
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(entries)
}

#[tauri::command]
fn read_file(cwd: String, path: String) -> Result<String, String> {
    let full_path = resolve_existing_workspace_path(&cwd, &path)?;
    std::fs::read_to_string(&full_path)
        .map_err(|error| format!("Failed to read {}: {}", full_path.display(), error))
}

#[tauri::command]
fn write_file(cwd: String, path: String, content: String) -> Result<(), String> {
    let full_path = resolve_writable_workspace_path(&cwd, &path)?;
    if let Some(parent) = full_path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    std::fs::write(&full_path, &content)
        .map_err(|error| format!("Failed to write {}: {}", full_path.display(), error))
}

#[derive(serde::Serialize)]
struct ReferencedFile {
    path: String,
    content: String,
}

const MAX_PREVIEW_BYTES: u64 = 2 * 1024 * 1024;

#[tauri::command(async)]
fn read_referenced_file(cwd: String, path: String) -> Result<ReferencedFile, String> {
    if cwd.trim().is_empty() {
        return Err("当前对话没有关联项目目录".to_string());
    }
    let root = Path::new(cwd.trim()).canonicalize().map_err(|error| error.to_string())?;
    let target = resolve_editor_target_path(&cwd, &path)?
        .canonicalize()
        .map_err(|error| error.to_string())?;
    let relative = target
        .strip_prefix(&root)
        .map_err(|_| "该文件不在当前项目目录内，无法预览".to_string())?;
    if target.metadata().map_err(|error| error.to_string())?.len() > MAX_PREVIEW_BYTES {
        return Err("文件超过 2MB，无法预览".to_string());
    }
    Ok(ReferencedFile {
        path: relative.to_string_lossy().replace('\\', "/"),
        content: std::fs::read_to_string(&target).map_err(|error| format!("无法读取文件：{error}"))?,
    })
}

#[tauri::command(async)]
fn open_in_editor(
    cwd: String,
    path: String,
    line: Option<u32>,
    column: Option<u32>,
) -> Result<(), String> {
    let target = resolve_editor_target_path(&cwd, &path)?;
    launch_in_idea(&target, line, column)
}

/// Only an existing SKILL.md named by absolute path may be revealed.
fn skill_file(path: &str) -> Result<std::path::PathBuf, String> {
    let target = std::path::PathBuf::from(path);
    if !target.is_absolute() || target.file_name() != Some(std::ffi::OsStr::new("SKILL.md")) {
        return Err("只能显示 SKILL.md 文件".into());
    }
    if !target.is_file() {
        return Err("文件不存在".into());
    }
    Ok(target)
}

#[tauri::command]
fn reveal_skill(path: String) -> Result<(), String> {
    let target = skill_file(&path)?;
    let status = std::process::Command::new("/usr/bin/open")
        .arg("-R")
        .arg(&target)
        .status()
        .map_err(|error| format!("无法打开 Finder：{error}"))?;
    if status.success() {
        Ok(())
    } else {
        Err("无法在 Finder 中显示".into())
    }
}

#[tauri::command]
fn list_system_fonts() -> Vec<String> {
    #[cfg(target_os = "macos")]
    {
        if let Ok(output) = std::process::Command::new("/usr/bin/atsutil")
            .args(["fonts", "-list"])
            .output()
        {
            if output.status.success() {
                return parse_atsutil_families(&String::from_utf8_lossy(&output.stdout));
            }
        }
    }
    Vec::new()
}

fn parse_atsutil_families(output: &str) -> Vec<String> {
    let mut in_families = false;
    let mut families = Vec::new();
    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed == "System Families:" {
            in_families = true;
            continue;
        }
        if !in_families || trimmed.is_empty() || trimmed.starts_with('.') {
            continue;
        }
        families.push(trimmed.to_string());
    }
    families.sort_by_key(|f| f.to_lowercase());
    families.dedup();
    families
}

const EDITOR_SEARCH_IGNORED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".nuxt",
    ".pnpm-store",
    ".worktrees",
    ".idea",
    ".codegraph",
    "__pycache__",
    ".venv",
    "out",
];

fn normalize_editor_query_path(raw_path: &str) -> Result<String, String> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
        return Err("文件路径无效".to_string());
    }
    let without_scheme = trimmed.strip_prefix("file://").unwrap_or(trimmed);
    let decoded = without_scheme.replace("%20", " ");
    Ok(decoded)
}

fn resolve_editor_target_path(cwd: &str, raw_path: &str) -> Result<PathBuf, String> {
    let cleaned = normalize_editor_query_path(raw_path)?;
    let candidate = PathBuf::from(&cleaned);
    if candidate.is_absolute() && candidate.is_file() {
        return Ok(candidate);
    }

    let cwd_trimmed = cwd.trim();
    if !cwd_trimmed.is_empty() {
        let root = Path::new(cwd_trimmed);
        let rel = cleaned.trim_start_matches("./");
        let direct = root.join(rel);
        if direct.is_file() {
            return Ok(direct);
        }

        // Fall back to suffix matching inside cwd for short references like `SourceOnlyMapping.tsx`
        // or `tableMapping/index.tsx`.
        let needle = rel.replace('\\', "/").trim_start_matches('/').to_string();
        if !needle.is_empty() && !needle.contains("..") {
            if let Some(found) = find_file_by_suffix(root, &needle) {
                return Ok(found);
            }
        }
    }

    Err(format!("未找到文件：{cleaned}"))
}

fn find_file_by_suffix(root: &Path, needle: &str) -> Option<PathBuf> {
    use std::collections::VecDeque;

    let mut queue = VecDeque::new();
    queue.push_back(root.to_path_buf());
    let mut visited = 0usize;
    const MAX_ENTRIES: usize = 300_000;
    let suffix = format!("/{needle}");
    let mut best: Option<(usize, PathBuf)> = None;

    while let Some(dir) = queue.pop_front() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            visited += 1;
            if visited > MAX_ENTRIES {
                return best.map(|(_, p)| p);
            }
            let path = entry.path();
            let Ok(ft) = entry.file_type() else { continue };
            if ft.is_dir() {
                let name = entry.file_name();
                let name = name.to_string_lossy();
                if EDITOR_SEARCH_IGNORED_DIRS.iter().any(|ignored| *ignored == name) {
                    continue;
                }
                queue.push_back(path);
                continue;
            }
            if !ft.is_file() {
                continue;
            }
            let Ok(rel) = path.strip_prefix(root) else { continue };
            let rel_str = rel.to_string_lossy().replace('\\', "/");
            if rel_str == needle || rel_str.ends_with(&suffix) {
                let depth = rel_str.matches('/').count();
                if best.as_ref().is_none_or(|(best_depth, _)| depth < *best_depth) {
                    best = Some((depth, path));
                }
            }
        }
    }

    best.map(|(_, p)| p)
}

fn idea_open_args(file: &Path, line: Option<u32>, column: Option<u32>) -> Vec<String> {
    let mut args = Vec::new();
    if let Some(l) = line.filter(|l| *l > 0) {
        args.push("--line".to_string());
        args.push(l.to_string());
        if let Some(c) = column.filter(|c| *c > 0) {
            args.push("--column".to_string());
            args.push(c.to_string());
        }
    }
    args.push(file.to_string_lossy().into_owned());
    args
}

fn find_idea_cli() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let mut candidates: Vec<PathBuf> = vec![
        PathBuf::from("/usr/local/bin/idea"),
        PathBuf::from("/opt/homebrew/bin/idea"),
        PathBuf::from("/Applications/IntelliJ IDEA.app/Contents/MacOS/idea"),
        PathBuf::from("/Applications/IntelliJ IDEA Ultimate.app/Contents/MacOS/idea"),
        PathBuf::from("/Applications/IntelliJ IDEA CE.app/Contents/MacOS/idea"),
    ];
    if let Some(home_dir) = home {
        candidates.insert(
            0,
            home_dir.join("Library/Application Support/JetBrains/Toolbox/scripts/idea"),
        );
        candidates.push(home_dir.join("Applications/IntelliJ IDEA.app/Contents/MacOS/idea"));
        candidates.push(home_dir.join("Applications/IntelliJ IDEA Ultimate.app/Contents/MacOS/idea"));
        candidates.push(home_dir.join("Applications/IntelliJ IDEA CE.app/Contents/MacOS/idea"));
    }
    if let Some(found) = candidates.into_iter().find(|p| p.is_file()) {
        return Some(found);
    }
    if let Ok(path_env) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_env) {
            let p = dir.join("idea");
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

fn launch_in_idea(file: &Path, line: Option<u32>, column: Option<u32>) -> Result<(), String> {
    use std::process::{Command, Stdio};

    let args = idea_open_args(file, line, column);
    if let Some(cli) = find_idea_cli() {
        Command::new(&cli)
            .args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| format!("启动 IntelliJ IDEA 失败：{error}"))?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        for app_name in ["IntelliJ IDEA", "IntelliJ IDEA Ultimate", "IntelliJ IDEA CE"] {
            let status = Command::new("/usr/bin/open")
                .args(["-a", app_name])
                .arg(file)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
            if status.is_ok_and(|s| s.success()) {
                return Ok(());
            }
        }
    }

    Err("未找到 IntelliJ IDEA，请确认已安装或配置 idea 命令行工具".to_string())
}

fn parse_git_numstat_with_status(output: &str, status: ChangedFileStatus) -> Vec<ChangedFile> {
    output
        .lines()
        .filter_map(|line| {
            let mut parts = line.splitn(3, '\t');
            let plus = parse_numstat_count(parts.next()?)?;
            let minus = parse_numstat_count(parts.next()?)?;
            let path = parts.next()?.trim();
            if path.is_empty() {
                return None;
            }

            Some(ChangedFile {
                path: path.to_string(),
                plus,
                minus,
                status,
            })
        })
        .collect()
}

fn parse_git_untracked_files(output: &str) -> Vec<ChangedFile> {
    output
        .lines()
        .map(str::trim)
        .filter(|path| !path.is_empty())
        .map(|path| ChangedFile {
            path: path.to_string(),
            plus: 0,
            minus: 0,
            status: ChangedFileStatus::Untracked,
        })
        .collect()
}

fn merge_git_diff_summaries(
    unstaged: Vec<ChangedFile>,
    staged: Vec<ChangedFile>,
    untracked: Vec<ChangedFile>,
) -> Vec<ChangedFile> {
    let mut files = BTreeMap::<String, ChangedFile>::new();

    for file in unstaged.into_iter().chain(staged).chain(untracked) {
        files
            .entry(file.path.clone())
            .and_modify(|current| {
                current.plus += file.plus;
                current.minus += file.minus;
                current.status = merge_changed_file_status(current.status, file.status);
            })
            .or_insert(file);
    }

    files.into_values().collect()
}

fn merge_changed_file_status(
    current: ChangedFileStatus,
    next: ChangedFileStatus,
) -> ChangedFileStatus {
    if current == next {
        return current;
    }
    if current == ChangedFileStatus::Untracked || next == ChangedFileStatus::Untracked {
        return ChangedFileStatus::Untracked;
    }
    ChangedFileStatus::Mixed
}

fn run_git(cwd: &Path, args: &[&str]) -> Result<String, String> {
    let output = std::process::Command::new("git")
        .arg("-C")
        .arg(cwd)
        .args(args)
        .output()
        .map_err(|error| error.to_string())?;

    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if message.is_empty() {
            format!("git {} exited with status {}", args.join(" "), output.status)
        } else {
            message
        });
    }

    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn run_git_args(cwd: &Path, args: &[String]) -> Result<String, String> {
    let output = std::process::Command::new("git")
        .arg("-C")
        .arg(cwd)
        .args(args)
        .output()
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if message.is_empty() {
            format!("git {} exited with status {}", args.join(" "), output.status)
        } else {
            message
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn run_git_with_allowed_statuses(
    cwd: &Path,
    args: &[&str],
    allowed_statuses: &[i32],
) -> Result<String, String> {
    let output = std::process::Command::new("git")
        .arg("-C")
        .arg(cwd)
        .args(args)
        .output()
        .map_err(|error| error.to_string())?;
    let code = output.status.code().unwrap_or(-1);
    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !allowed_statuses.contains(&code) {
        return Err(if stderr.is_empty() {
            format!("git {} exited with status {}", args.join(" "), output.status)
        } else {
            stderr
        });
    }
    if code != 0 && stdout.trim().is_empty() && !stderr.is_empty() {
        return Err(stderr);
    }
    Ok(stdout)
}

fn git_repository_root(cwd: &str) -> Result<PathBuf, String> {
    let working_directory = canonical_git_working_directory(cwd)?;
    let root = run_git(&working_directory, &["rev-parse", "--show-toplevel"])?;
    PathBuf::from(root.trim()).canonicalize().map_err(|error| error.to_string())
}

fn canonical_git_working_directory(cwd: &str) -> Result<PathBuf, String> {
    let candidate = Path::new(cwd);
    if cwd.trim().is_empty() || !candidate.is_absolute() {
        return Err("Git working directory must be an absolute path".to_string());
    }
    let canonical = candidate.canonicalize().map_err(|error| error.to_string())?;
    if !canonical.is_dir() {
        return Err("Git working directory must be a directory".to_string());
    }
    Ok(canonical)
}

fn git_path_is_tracked(repository: &Path, path: &str) -> Result<bool, String> {
    let output = std::process::Command::new("git")
        .arg("-C")
        .arg(repository)
        .args(["ls-files", "--error-unmatch", "--", path])
        .output()
        .map_err(|error| error.to_string())?;
    Ok(output.status.success())
}

fn validate_git_relative_path(path: &str) -> Result<(), String> {
    let candidate = Path::new(path);
    if path.trim().is_empty() || candidate.is_absolute() {
        return Err("Git file path must be a non-empty relative path".to_string());
    }
    if candidate.components().any(|component| !matches!(component, Component::Normal(_))) {
        return Err("Git file path cannot escape the workspace".to_string());
    }
    Ok(())
}

fn validate_existing_git_file_path(repository: &Path, path: &str) -> Result<PathBuf, String> {
    validate_git_relative_path(path)?;
    let resolved = repository.join(path).canonicalize().map_err(|error| error.to_string())?;
    if !resolved.starts_with(repository) {
        return Err("Git file path cannot escape the workspace".to_string());
    }
    if !resolved.is_file() {
        return Err("Git file path must point to a file".to_string());
    }
    Ok(resolved)
}

fn validate_workspace_relative_path(path: &str, allow_empty: bool) -> Result<(), String> {
    let candidate = Path::new(path);
    if (!allow_empty && path.trim().is_empty()) || candidate.is_absolute() {
        return Err("Workspace path must be relative".to_string());
    }
    if candidate.components().any(|component| !matches!(component, Component::Normal(_))) {
        if allow_empty && path.trim().is_empty() {
            return Ok(());
        }
        return Err("Workspace path cannot escape the workspace".to_string());
    }
    Ok(())
}

fn resolve_existing_workspace_path(cwd: &str, path: &str) -> Result<PathBuf, String> {
    validate_workspace_relative_path(path, true)?;
    let root = Path::new(cwd).canonicalize().map_err(|error| error.to_string())?;
    let full_path = root.join(path);
    let resolved = full_path.canonicalize().map_err(|error| error.to_string())?;
    if !resolved.starts_with(&root) {
        return Err("Workspace path cannot escape the workspace".to_string());
    }
    Ok(resolved)
}

fn resolve_writable_workspace_path(cwd: &str, path: &str) -> Result<PathBuf, String> {
    validate_workspace_relative_path(path, false)?;
    let root = Path::new(cwd).canonicalize().map_err(|error| error.to_string())?;
    let full_path = root.join(path);
    if let Ok(metadata) = std::fs::symlink_metadata(&full_path) {
        let resolved = full_path.canonicalize().map_err(|error| error.to_string())?;
        if !resolved.starts_with(&root) {
            return Err("Workspace path cannot escape the workspace".to_string());
        }
        return Ok(if metadata.file_type().is_symlink() { resolved } else { full_path });
    }
    let parent = full_path
        .parent()
        .ok_or_else(|| "Workspace path has no parent".to_string())?;
    let existing_parent = nearest_existing_ancestor(parent)?;
    let resolved_parent = existing_parent.canonicalize().map_err(|error| error.to_string())?;
    if !resolved_parent.starts_with(&root) {
        return Err("Workspace path cannot escape the workspace".to_string());
    }
    Ok(full_path)
}

fn nearest_existing_ancestor(path: &Path) -> Result<PathBuf, String> {
    let mut current = path;
    loop {
        if current.exists() {
            return Ok(current.to_path_buf());
        }
        current = current
            .parent()
            .ok_or_else(|| "Workspace path has no existing parent".to_string())?;
    }
}

fn task_worktrees_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("task-worktrees"))
}

fn ensure_isolated_task_worktree(task_worktrees_root: &Path, cwd: &str) -> Result<(), String> {
    let root = task_worktrees_root.canonicalize().map_err(|error| error.to_string())?;
    let workspace = Path::new(cwd).canonicalize().map_err(|error| error.to_string())?;
    if workspace == root || !workspace.starts_with(&root) {
        return Err("Git restore is only available for isolated task worktrees".to_string());
    }
    Ok(())
}

fn git_restore_args(paths: &[String]) -> Vec<String> {
    let mut args = vec![
        "restore".to_string(),
        "--source=HEAD".to_string(),
        "--staged".to_string(),
        "--worktree".to_string(),
        "--".to_string(),
    ];
    args.extend(paths.iter().cloned());
    args
}

fn git_clean_args(dry_run: bool, paths: &[String]) -> Vec<String> {
    let mut args = vec!["clean".to_string(), "-f".to_string()];
    if dry_run {
        args.push("-n".to_string());
    }
    args.push("--".to_string());
    args.extend(paths.iter().cloned());
    args
}

fn task_branch_name(task_id: &str) -> String {
    let normalized = task_id
        .chars()
        .map(|character| if character.is_ascii_alphanumeric() { character.to_ascii_lowercase() } else { '-' })
        .collect::<String>();
    let normalized = normalized.trim_matches('-');
    format!("codebench/task-{}", if normalized.is_empty() { "task" } else { normalized })
}

fn repository_workspace_key(repository: &Path) -> String {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    repository.hash(&mut hasher);
    format!("{:x}", hasher.finish())
}

fn git_file_patch_args(path: &str, status: ChangedFileStatus) -> Vec<&str> {
    match status {
        ChangedFileStatus::Staged => vec!["diff", "--cached", "--", path],
        ChangedFileStatus::Untracked => vec!["diff", "--no-index", "--", "/dev/null", path],
        ChangedFileStatus::Mixed | ChangedFileStatus::Unstaged => vec!["diff", "--", path],
    }
}

fn diff_allowed_statuses(args: &[&str]) -> &'static [i32] {
    if args.contains(&"--no-index") {
        &[0, 1]
    } else {
        &[0]
    }
}

fn build_git_file_patch_sections<F>(
    path: &str,
    status: ChangedFileStatus,
    mut run: F,
) -> Result<Vec<GitFilePatchSection>, String>
where
    F: FnMut(&[&str]) -> Result<String, String>,
{
    validate_git_relative_path(path)?;

    if status == ChangedFileStatus::Mixed {
        return Ok(vec![
            GitFilePatchSection {
                title: "未暂存变更".to_string(),
                patch: run(&["diff", "--", path])?,
            },
            GitFilePatchSection {
                title: "已暂存变更".to_string(),
                patch: run(&["diff", "--cached", "--", path])?,
            },
        ]);
    }

    Ok(vec![GitFilePatchSection {
        title: changed_file_status_patch_title(status).to_string(),
        patch: run(&git_file_patch_args(path, status))?,
    }])
}

fn build_git_file_patch(repository: &Path, path: &str, status: ChangedFileStatus) -> Result<Vec<GitFilePatchSection>, String> {
    if status == ChangedFileStatus::Untracked {
        validate_existing_git_file_path(repository, path)?;
    }
    build_git_file_patch_sections(path, status, |args| {
        run_git_with_allowed_statuses(repository, args, diff_allowed_statuses(args))
    })
}

fn changed_file_status_patch_title(status: ChangedFileStatus) -> &'static str {
    match status {
        ChangedFileStatus::Mixed => "变更",
        ChangedFileStatus::Staged => "已暂存变更",
        ChangedFileStatus::Unstaged => "未暂存变更",
        ChangedFileStatus::Untracked => "未跟踪文件",
    }
}

fn parse_numstat_count(value: &str) -> Option<u32> {
    if value == "-" {
        return Some(0);
    }
    value.parse().ok()
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .manage(agent_cli::Runs::default())
        .setup(|app| {
            let handle = app.handle().clone();
            std::thread::spawn(move || prune_unused_attachments(&handle));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            save_chat_export,
            agent_cli::detect_agent_clis,
            agent_cli::tool_search_path,
            agent_cli::run_codex_stream,
            agent_cli::cancel_codex_run,
            load_run_settings,
            save_run_settings,
            load_workspace_state,
            save_workspace_state,
            append_audit_record,
            load_audit_records,
            clear_audit_records,
            load_git_diff_summary,
            load_git_change_marks,
            load_git_file_patch,
            create_task_worktree,
            team_git::team_base, team_git::team_snapshot, team_git::team_patch,
            team_checks::team_check, team_checks::cancel_team_check, team_checks::team_diff,
            checkpoint::begin_checkpoint,
            checkpoint::finish_checkpoint,
            checkpoint::restore_checkpoint,
            restore_git_changes,
            list_directory,
            read_file,
            read_referenced_file,
            write_file,
            open_in_editor,
            reveal_skill,
            list_system_fonts,
            save_attachment,
            list_models,
            codex_config_model,
            codex_model_list,
            notifications::task_notification,
            bots::bots_root,
            bots::list_bots,
            bots::save_bot,
            bots::delete_bot,
            bots::read_bot_file,
            bots::write_bot_file
        ])
        .run(tauri::generate_context!())
        .expect("failed to run tauri app");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_existing_skill_file_can_be_revealed() {
        let root = std::env::temp_dir().join(format!("am-reveal-{}", std::process::id()));
        std::fs::create_dir_all(root.join("folder/SKILL.md")).unwrap();
        std::fs::write(root.join("SKILL.md"), "x").unwrap();
        std::fs::write(root.join("notes.md"), "x").unwrap();
        let text = |path: std::path::PathBuf| path.to_string_lossy().into_owned();
        assert!(skill_file(&text(root.join("SKILL.md"))).is_ok());
        assert!(skill_file("SKILL.md").is_err());
        for bad in ["notes.md", "missing/SKILL.md", "folder/SKILL.md"] {
            assert!(reveal_skill(text(root.join(bad))).is_err(), "{bad}");
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn referenced_files_are_found_by_name_in_large_projects() {
        let root = std::env::temp_dir().join(format!("am-big-{}", std::process::id()));
        std::fs::create_dir_all(root.join("module/src")).unwrap();
        for i in 0..16_000 {
            std::fs::write(root.join(format!("filler-{i}")), "").unwrap();
        }
        std::fs::write(root.join("module/src/Deep.java"), "class Deep {}").unwrap();

        let found = read_referenced_file(root.to_string_lossy().into_owned(), "Deep.java".into());
        let _ = std::fs::remove_dir_all(&root);
        assert_eq!(found.unwrap().path, "module/src/Deep.java");
    }

    #[test]
    fn referenced_files_resolve_by_name_but_stay_inside_the_workspace() {
        let base = std::env::temp_dir().join(format!("am-ref-{}", std::process::id()));
        let root = base.join("project");
        std::fs::create_dir_all(root.join("src/db")).unwrap();
        std::fs::write(root.join("src/db/Dialect.java"), "class A {}").unwrap();
        std::fs::write(base.join("secret.txt"), "no").unwrap();
        let cwd = root.to_string_lossy().into_owned();

        let found = read_referenced_file(cwd.clone(), "Dialect.java".into()).unwrap();
        assert_eq!((found.path.as_str(), found.content.as_str()), ("src/db/Dialect.java", "class A {}"));
        assert!(read_referenced_file(cwd.clone(), "../secret.txt".into()).is_err());
        assert!(read_referenced_file(cwd, base.join("secret.txt").to_string_lossy().into_owned()).is_err());
        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn model_list_urls_and_parsing() {
        assert_eq!(model_list_urls("")[0], "https://api.anthropic.com/v1/models?limit=1000");
        let urls = model_list_urls("https://api.deepseek.com/anthropic/");
        assert_eq!(urls[0], "https://api.deepseek.com/anthropic/v1/models?limit=1000");
        assert!(urls.contains(&"https://api.deepseek.com/models".to_string()));
        assert_eq!(parse_model_ids(r#"{"data":[{"id":"b"},{"id":"a"},{"id":"a"}]}"#), Some(vec!["a".into(), "b".into()]));
        assert_eq!(parse_model_ids("{}"), None);
        assert!(curl_quote("a\nb").is_err());
        assert_eq!(curl_quote("a\"b").unwrap(), "a\\\"b");
    }

    #[test]
    fn attachments_are_written_with_validated_extension() {
        let dir = std::env::temp_dir().join(format!("am-att-{}", std::process::id()));
        let path = write_attachment(&dir, "png", b"img").unwrap();
        assert!(path.ends_with(".png") && std::fs::read(&path).unwrap() == b"img");
        assert!(write_attachment(&dir, "../x", b"img").is_err());
        assert!(write_attachment(&dir, "png", b"").is_err());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn prune_removes_only_old_unreferenced_paste_files() {
        use std::time::{Duration, SystemTime};
        let dir = std::env::temp_dir().join(format!("am-prune-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for name in ["paste-old-unused.png", "paste-old-used.png", "paste-new-unused.png", "notes.txt"] {
            std::fs::write(dir.join(name), b"x").unwrap();
        }
        let day = Duration::from_secs(24 * 60 * 60);
        let referenced = r#"{"chats":[{"contextReferences":["/h/.agentmatrix/attachments/paste-old-used.png"]}]}"#;
        // Everything is "now"; pretend 31 days have passed for the age check.
        let future = SystemTime::now() + day * 31;
        let removed = prune_attachments(&dir, referenced, day * 30, future);
        assert_eq!(removed, 2);
        assert!(!dir.join("paste-old-unused.png").exists());
        assert!(dir.join("paste-old-used.png").exists(), "referenced file must stay");
        assert!(dir.join("notes.txt").exists(), "non-paste files are never touched");
        // Not yet 30 days old: kept even when unreferenced.
        std::fs::write(dir.join("paste-fresh.png"), b"x").unwrap();
        assert_eq!(prune_attachments(&dir, referenced, day * 30, SystemTime::now()), 0);
        assert!(dir.join("paste-fresh.png").exists());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn settings_db_moves_to_agentmatrix_home_once() {
        let base = std::env::temp_dir().join(format!("am-db-{}", std::process::id()));
        let (root, legacy) = (base.join("home/.agentmatrix"), base.join("legacy"));
        std::fs::create_dir_all(&legacy).unwrap();
        std::fs::write(legacy.join("settings.db"), b"old").unwrap();
        let path = resolve_settings_db(&root, &legacy).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"old");
        std::fs::write(&path, b"new").unwrap();
        resolve_settings_db(&root, &legacy).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"new");
        assert!(legacy.join("settings.db").exists());
        std::fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn marks_every_changed_path_without_writing_to_the_repository() {
        let root = std::env::temp_dir().join(format!("botyard-marks-{}", std::process::id()));
        std::fs::remove_dir_all(&root).ok();
        std::fs::create_dir_all(&root).unwrap();
        let cwd = root.to_string_lossy().into_owned();
        let git = |args: &[&str]| run_git(&root, args).unwrap();
        let write = |name: &str, text: &str| std::fs::write(root.join(name), text).unwrap();
        git(&["init", "-q"]);
        git(&["config", "user.email", "test@example.invalid"]);
        git(&["config", "user.name", "test"]);
        for name in ["staged.txt", "edited.txt", "gone.txt", "clean.txt", "from.txt", "中文 名.txt"] {
            write(name, name);
        }
        git(&["add", "-A"]);
        git(&["commit", "-qm", "base"]);
        write("staged.txt", "staged change");
        git(&["add", "staged.txt"]);
        write("edited.txt", "edit");
        write("中文 名.txt", "改过");
        std::fs::remove_file(root.join("gone.txt")).unwrap();
        git(&["mv", "from.txt", "to.txt"]);
        write("新 文件.txt", "new");

        let snapshot = || {
            (
                git(&["status", "--porcelain"]),
                run_git(&root, &["count-objects", "-v"]).unwrap(),
                std::fs::read(root.join(".git/index")).unwrap(),
            )
        };
        let before = snapshot();
        let marks = load_git_change_marks(cwd.clone()).unwrap();
        assert_eq!(snapshot().2, before.2);
        assert_eq!(snapshot(), before);

        let mut listed: Vec<_> = load_git_diff_summary(cwd.clone())
            .unwrap()
            .into_iter()
            .map(|file| file.path)
            .collect();
        listed.sort();
        let mut expected = vec![
            "edited.txt", "from.txt", "gone.txt", "staged.txt", "to.txt", "中文 名.txt", "新 文件.txt",
        ];
        expected.sort();
        assert_eq!(listed, expected);
        assert_eq!(marks.keys().collect::<Vec<_>>(), expected);
        assert_eq!(marks["gone.txt"], "deleted");

        write("edited.txt", "edit again");
        write("新 文件.txt", "newer");
        let after = load_git_change_marks(cwd).unwrap();
        assert_ne!(after["edited.txt"], marks["edited.txt"]);
        assert_ne!(after["新 文件.txt"], marks["新 文件.txt"]);
        assert_eq!(after["staged.txt"], marks["staged.txt"]);
        std::fs::remove_dir_all(&root).ok();

        assert!(load_git_change_marks(std::env::temp_dir().to_string_lossy().into_owned()).is_err());
    }

    #[test]
    fn parses_git_numstat_output_into_changed_files() {
        let files = parse_git_numstat_with_status(
            "12\t4\tapps/desktop/src/App.tsx\n-\t-\tassets/logo.png\n",
            ChangedFileStatus::Unstaged,
        );

        assert_eq!(files.len(), 2);
        assert_eq!(files[0].path, "apps/desktop/src/App.tsx");
        assert_eq!(files[0].plus, 12);
        assert_eq!(files[0].minus, 4);
        assert_eq!(files[0].status, ChangedFileStatus::Unstaged);
        assert_eq!(files[1].path, "assets/logo.png");
        assert_eq!(files[1].plus, 0);
        assert_eq!(files[1].minus, 0);
    }

    #[test]
    fn merges_unstaged_staged_and_untracked_diff_summaries() {
        let files = merge_git_diff_summaries(
            parse_git_numstat_with_status("3\t1\tapps/desktop/src/App.tsx\n", ChangedFileStatus::Unstaged),
            parse_git_numstat_with_status("2\t0\tapps/desktop/src/App.tsx\n4\t2\tREADME.md\n", ChangedFileStatus::Staged),
            vec![ChangedFile {
                path: "new-file.txt".to_string(),
                plus: 0,
                minus: 0,
                status: ChangedFileStatus::Untracked,
            }],
        );

        assert_eq!(files.len(), 3);
        let app_file = files
            .iter()
            .find(|file| file.path == "apps/desktop/src/App.tsx")
            .expect("merged app file");
        assert_eq!(app_file.plus, 5);
        assert_eq!(app_file.minus, 1);
        assert_eq!(app_file.status, ChangedFileStatus::Mixed);
        assert_eq!(
            files.iter().find(|file| file.path == "README.md").map(|file| file.status),
            Some(ChangedFileStatus::Staged)
        );
        assert_eq!(
            files.iter().find(|file| file.path == "new-file.txt").map(|file| file.status),
            Some(ChangedFileStatus::Untracked)
        );
    }

    #[test]
    fn builds_git_file_patch_args_with_path_separator() {
        assert_eq!(
            git_file_patch_args("apps/desktop/src/App.tsx", ChangedFileStatus::Mixed),
            vec!["diff", "--", "apps/desktop/src/App.tsx"]
        );
        assert_eq!(
            git_file_patch_args("src-tauri/src/lib.rs", ChangedFileStatus::Staged),
            vec!["diff", "--cached", "--", "src-tauri/src/lib.rs"]
        );
        assert_eq!(
            git_file_patch_args("notes/new-plan.md", ChangedFileStatus::Untracked),
            vec!["diff", "--no-index", "--", "/dev/null", "notes/new-plan.md"]
        );
    }

    #[test]
    fn builds_a_safe_branch_name_for_a_task_worktree() {
        assert_eq!(
            task_branch_name("task 123/feature"),
            "codebench/task-task-123-feature"
        );
    }

    #[test]
    fn rejects_git_paths_that_escape_the_workspace() {
        assert!(validate_git_relative_path("apps/desktop/src/App.tsx").is_ok());
        assert!(validate_git_relative_path("../outside.txt").is_err());
        assert!(validate_git_relative_path("/tmp/outside.txt").is_err());
        assert!(build_git_file_patch_sections(
            "../outside.txt",
            ChangedFileStatus::Unstaged,
            |_| Ok(String::new()),
        ).is_err());
    }

    #[test]
    fn rejects_relative_git_working_directories() {
        assert!(git_repository_root(".").is_err());
        assert!(git_repository_root("../outside").is_err());
        assert!(git_repository_root("").is_err());

        let root = temp_test_dir("git-cwd-file");
        std::fs::create_dir_all(&root).expect("create root");
        let file_path = root.join("not-a-directory");
        std::fs::write(&file_path, "not a directory").expect("write cwd file");
        assert!(git_repository_root(file_path.to_str().unwrap()).is_err());

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_file_editor_paths_that_escape_the_workspace() {
        let root = temp_test_dir("workspace-paths");
        std::fs::create_dir_all(root.join("src")).expect("create src");
        std::fs::write(root.join("src").join("main.ts"), "export {}\n").expect("write file");

        assert!(resolve_existing_workspace_path(root.to_str().unwrap(), "src/main.ts").is_ok());
        assert!(resolve_existing_workspace_path(root.to_str().unwrap(), "../outside.txt").is_err());
        assert!(resolve_writable_workspace_path(root.to_str().unwrap(), "src/new.ts").is_ok());
        assert!(resolve_writable_workspace_path(root.to_str().unwrap(), "../outside.txt").is_err());

        let _ = std::fs::remove_dir_all(root);
    }

    #[cfg(unix)]
    #[test]
    fn rejects_file_editor_symlinks_that_escape_the_workspace() {
        let root = temp_test_dir("workspace-symlink-root");
        let outside = temp_test_dir("workspace-symlink-outside");
        std::fs::create_dir_all(&root).expect("create root");
        std::fs::create_dir_all(&outside).expect("create outside");
        std::fs::write(outside.join("secret.txt"), "secret\n").expect("write outside");
        std::os::unix::fs::symlink(&outside, root.join("outside-link")).expect("create symlink");

        assert!(resolve_existing_workspace_path(root.to_str().unwrap(), "outside-link/secret.txt").is_err());
        assert!(resolve_writable_workspace_path(root.to_str().unwrap(), "outside-link/new.txt").is_err());

        let _ = std::fs::remove_dir_all(root);
        let _ = std::fs::remove_dir_all(outside);
    }

    #[cfg(unix)]
    #[test]
    fn rejects_file_editor_final_symlink_files_that_escape_the_workspace() {
        let root = temp_test_dir("workspace-final-symlink-root");
        let outside = temp_test_dir("workspace-final-symlink-outside");
        std::fs::create_dir_all(&root).expect("create root");
        std::fs::create_dir_all(&outside).expect("create outside");
        let outside_file = outside.join("secret.txt");
        std::fs::write(&outside_file, "secret\n").expect("write outside");
        std::os::unix::fs::symlink(&outside_file, root.join("link.txt")).expect("create symlink");

        assert!(resolve_writable_workspace_path(root.to_str().unwrap(), "link.txt").is_err());

        let _ = std::fs::remove_dir_all(root);
        let _ = std::fs::remove_dir_all(outside);
    }

    #[test]
    fn rejects_restore_outside_task_worktree_root() {
        let task_root = temp_test_dir("task-worktrees");
        let shared = temp_test_dir("shared-workspace");
        let isolated = task_root.join("repo-key").join("task-1");
        std::fs::create_dir_all(&isolated).expect("create isolated");
        std::fs::create_dir_all(&shared).expect("create shared");

        assert!(ensure_isolated_task_worktree(&task_root, isolated.to_str().unwrap()).is_ok());
        assert!(ensure_isolated_task_worktree(&task_root, shared.to_str().unwrap()).is_err());

        let _ = std::fs::remove_dir_all(task_root);
        let _ = std::fs::remove_dir_all(shared);
    }

    #[test]
    fn rejects_missing_untracked_patch_paths_before_no_index_diff() {
        let root = temp_test_dir("missing-untracked-patch");
        std::fs::create_dir_all(&root).expect("create root");

        assert!(validate_existing_git_file_path(&root, "missing.txt").is_err());

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn restores_tracked_files_in_one_git_invocation() {
        assert_eq!(
            git_restore_args(&["apps/desktop/src/App.tsx".to_string(), "README.md".to_string()]),
            vec!["restore", "--source=HEAD", "--staged", "--worktree", "--", "apps/desktop/src/App.tsx", "README.md"]
        );
    }

    #[test]
    fn builds_mixed_file_patch_sections_for_unstaged_and_staged_changes() {
        let sections = build_git_file_patch_sections(
            "apps/desktop/src/App.tsx",
            ChangedFileStatus::Mixed,
            |args: &[&str]| Ok(format!("git {}", args.join(" "))),
        )
        .expect("mixed patch sections");

        assert_eq!(sections.len(), 2);
        assert_eq!(sections[0].title, "未暂存变更");
        assert_eq!(sections[0].patch, "git diff -- apps/desktop/src/App.tsx");
        assert_eq!(sections[1].title, "已暂存变更");
        assert_eq!(sections[1].patch, "git diff --cached -- apps/desktop/src/App.tsx");
    }

    #[test]
    fn allows_no_index_diff_status_for_untracked_patch_preview() {
        assert_eq!(diff_allowed_statuses(&["diff", "--no-index", "--", "/dev/null", "new.txt"]), &[0, 1]);
        assert_eq!(diff_allowed_statuses(&["diff", "--", "src/lib.rs"]), &[0]);
    }

    #[test]
    fn resolves_editor_target_paths_by_exact_relative_and_suffix() {
        let root = temp_test_dir("editor-target");
        let nested = root.join("src/components/tableMapping");
        std::fs::create_dir_all(&nested).expect("create nested");
        let target = nested.join("index.tsx");
        std::fs::write(&target, "export const x = 1;").expect("write target");

        let cwd = root.to_string_lossy().into_owned();
        assert_eq!(
            resolve_editor_target_path(&cwd, "src/components/tableMapping/index.tsx").unwrap(),
            target
        );
        assert_eq!(
            resolve_editor_target_path(&cwd, "tableMapping/index.tsx").unwrap(),
            target
        );
        assert_eq!(
            resolve_editor_target_path(&cwd, &format!("file://{}", target.display())).unwrap(),
            target
        );
        assert!(resolve_editor_target_path(&cwd, "missing.tsx").is_err());

        assert_eq!(
            idea_open_args(&target, Some(156), None),
            vec!["--line".to_string(), "156".to_string(), target.to_string_lossy().into_owned()]
        );
        assert_eq!(
            idea_open_args(&target, Some(156), Some(8)),
            vec!["--line".to_string(), "156".to_string(), "--column".to_string(), "8".to_string(), target.to_string_lossy().into_owned()]
        );

        let _ = std::fs::remove_dir_all(root);
    }

    fn temp_test_dir(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "codebench-{}-{}",
            name,
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("time")
                .as_nanos()
        ));
        let _ = std::fs::remove_dir_all(&path);
        path
    }
}

fn codex_home() -> Option<std::path::PathBuf> {
    use std::{env, path::PathBuf};
    env::var_os("CODEX_HOME").map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|h| PathBuf::from(h).join(".codex")))
}

#[tauri::command]
fn codex_config_model() -> Option<String> {
    let config = std::fs::read_to_string(codex_home()?.join("config.toml")).ok()?.parse::<toml::Table>().ok()?;
    Some(config.get("model")?.as_str()?.to_owned())
}

#[tauri::command]
fn codex_model_list() -> Option<Vec<String>> {
    let bytes = std::fs::read(codex_home()?.join("models_cache.json")).ok()?;
    let cache: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
    Some(cache.get("models")?.as_array()?.iter()
        .filter(|m| m["visibility"] == "list")
        .filter_map(|m| m["slug"].as_str().map(str::to_owned))
        .collect())
}
