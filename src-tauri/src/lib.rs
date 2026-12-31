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
    let snippet = request.headers().get("x-snippet").is_some();
    let supported = if snippet {
        matches!(extension.as_str(), "xlsx" | "csv" | "png" | "txt" | "rs" | "js" | "ts" | "tsx" | "jsx" | "py" | "java" | "go" | "sql" | "css" | "html" | "json" | "md" | "yaml" | "sh" | "xml" | "cpp" | "c" | "toml")
    } else {
        matches!(extension.as_str(), "json" | "md" | "html" | "pdf")
    };
    if !supported {
        return Err("不支持的导出格式".into());
    }
    let owned_data = data.to_vec();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(file) = app.dialog().file()
            .add_filter(extension.to_uppercase(), &[&extension])
            .set_file_name(format!("{}.{extension}", if matches!(extension.as_str(),"xlsx"|"csv") {"表格"} else if snippet { "代码片段" } else { "聊天记录" }))
            .blocking_save_file() else {
                return Ok(false);
            };
        let path = file.into_path().map_err(|e| e.to_string())?;
        if path.extension().and_then(|ext| ext.to_str()) != Some(extension.as_str()) {
            return Err(format!("请使用 .{extension} 扩展名"));
        }
        std::fs::write(path, owned_data).map_err(|e| e.to_string())?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

mod agy;
mod mcp_probe;
mod menu_status;
mod notifications;
mod bots;
mod checkpoint;
mod team_git;
mod team_checks;
mod settings_store;

use settings_store::{
    load_attachment_references_from_path, load_run_settings_with_secrets,
    load_workspace_state_from_path, save_run_settings_with_secrets, save_workspace_state_to_path,
    KeychainStore, RunSettings,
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
#[tauri::command(async)]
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
#[tauri::command(async)]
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
    use std::sync::atomic::{AtomicU64, Ordering};
    static ATTACHMENT_SEQ: AtomicU64 = AtomicU64::new(1);
    let normalized = ext.to_ascii_lowercase();
    if !matches!(
        normalized.as_str(),
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "heic" | "heif" | "svg" | "ico" | "avif"
    ) {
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
    let seq = ATTACHMENT_SEQ.fetch_add(1, Ordering::Relaxed);
    let path = dir.join(format!("paste-{nanos}-{seq}.{normalized}"));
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
    let Ok(Some(referenced)) = load_attachment_references_from_path(&db) else { return };
    prune_attachments(
        &home.join(".agentmatrix").join("attachments"),
        &referenced,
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

#[tauri::command(async)]
fn load_run_settings(app: tauri::AppHandle) -> Result<Option<RunSettings>, String> {
    load_run_settings_with_secrets(settings_db_path(&app)?, &KeychainStore)
}

#[tauri::command(async)]
fn save_run_settings(app: tauri::AppHandle, settings: RunSettings) -> Result<(), String> {
    save_run_settings_with_secrets(settings_db_path(&app)?, settings, &KeychainStore)
}

#[tauri::command(async)]
fn load_workspace_state(app: tauri::AppHandle) -> Result<Option<serde_json::Value>, String> {
    load_workspace_state_from_path(settings_db_path(&app)?).map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn save_workspace_state(
    app: tauri::AppHandle,
    state: serde_json::Value,
    changed: serde_json::Map<String, serde_json::Value>,
    thread_ids: Vec<String>,
) -> Result<(), String> {
    save_workspace_state_to_path(settings_db_path(&app)?, state, changed, &thread_ids).map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn current_git_branch(cwd: String) -> Result<String, String> {
    let directory = canonical_git_working_directory(&cwd)?;
    run_git(&directory, &["symbolic-ref", "--quiet", "--short", "HEAD"])
        .map(|name| name.trim().to_owned())
}

#[tauri::command(async)]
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
#[tauri::command(async)]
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

#[tauri::command(async)]
fn load_git_file_patch(
    cwd: String,
    path: String,
    status: ChangedFileStatus,
) -> Result<GitFilePatch, String> {
    let repository = git_repository_root(&cwd)?;
    build_git_file_patch(&repository, &path, status).map(|sections| GitFilePatch { sections })
}

#[tauri::command(async)]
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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceCommandOutput {
    stdout: String,
    stderr: String,
    exit_code: i32,
    duration_ms: u64,
    cwd: String,
}

fn primary_git_worktree(worktree_dir: &Path) -> Result<PathBuf, String> {
    let listing = run_git(worktree_dir, &["worktree", "list", "--porcelain"])?;
    for line in listing.lines() {
        if let Some(path) = line.strip_prefix("worktree ") {
            let candidate = PathBuf::from(path.trim());
            if candidate.is_dir() {
                return candidate.canonicalize().map_err(|e| e.to_string());
            }
        }
    }
    Err("无法定位主仓库目录".to_string())
}

// `GIT_LITERAL_PATHSPECS=1` turns off glob/magic pathspec matching, so a name like
// `app/[id].tsx` matches only itself instead of also matching `app/i.tsx`. `-c
// core.literalPathspecs=true` does not reliably take effect for this (pathspec parsing
// reads it too early), so the env var is used instead.
fn run_git_args_literal(cwd: &Path, args: &[String]) -> Result<String, String> {
    let output = std::process::Command::new("git")
        .arg("-C")
        .arg(cwd)
        .env("GIT_LITERAL_PATHSPECS", "1")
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

#[tauri::command(async)]
fn commit_git_changes(cwd: String, message: String, files: Vec<String>) -> Result<String, String> {
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return Err("请填写提交说明".to_string());
    }
    if files.is_empty() {
        return Err("请至少选择一个要提交的文件".to_string());
    }
    for file in &files {
        validate_git_relative_path(file)?;
    }
    let repository = git_repository_root(&cwd)?;

    for file in &files {
        // `git add` with a literal pathspec errors ("did not match any files") both when the
        // path has no changes at all, and when it is already staged exactly as it should be
        // (e.g. already `git rm`/`git mv`-ed) with nothing left in the worktree to pick up.
        // Skip `add` in both cases rather than let that error abort the whole commit.
        let status = run_git_args_literal(
            &repository,
            &["status".to_string(), "--porcelain=v1".to_string(), "--".to_string(), file.clone()],
        )?;
        let nothing_to_add = status
            .lines()
            .next()
            .is_none_or(|line| line.as_bytes().get(1) == Some(&b' '));
        if nothing_to_add {
            continue;
        }
        run_git_args_literal(&repository, &["add".to_string(), "--".to_string(), file.clone()])?;
    }

    let mut commit_args: Vec<String> = vec!["commit".to_string(), "-m".to_string(), trimmed.to_string(), "--".to_string()];
    commit_args.extend(files.iter().cloned());
    run_git_args_literal(&repository, &commit_args)?;

    let hash = run_git(&repository, &["rev-parse", "--short", "HEAD"])
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    Ok(if hash.is_empty() {
        format!("已提交：{trimmed}")
    } else {
        format!("已提交 {hash} · {trimmed}（{} 个文件）", files.len())
    })
}

/// Git state that blocks a merge because something else (or an earlier failed attempt) is mid-flight.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum GitInProgressState {
    Merge,
    CherryPick,
    Revert,
    Rebase,
}

impl GitInProgressState {
    fn label(self) -> &'static str {
        match self {
            GitInProgressState::Merge => "未完成的合并",
            GitInProgressState::CherryPick => "未完成的 cherry-pick",
            GitInProgressState::Revert => "未完成的 revert",
            GitInProgressState::Rebase => "未完成的 rebase",
        }
    }
}

/// Resolves a git bookkeeping path (e.g. "MERGE_HEAD") via git itself, so this works whether
/// `.git` is a directory or (as in a worktree) a file pointing elsewhere.
fn git_bookkeeping_path(repo: &Path, name: &str) -> Result<PathBuf, String> {
    let relative = run_git(repo, &["rev-parse", "--git-path", name])?;
    Ok(repo.join(relative.trim()))
}

fn git_in_progress_state(repo: &Path) -> Result<Option<GitInProgressState>, String> {
    if git_bookkeeping_path(repo, "MERGE_HEAD")?.exists() {
        return Ok(Some(GitInProgressState::Merge));
    }
    if git_bookkeeping_path(repo, "CHERRY_PICK_HEAD")?.exists() {
        return Ok(Some(GitInProgressState::CherryPick));
    }
    if git_bookkeeping_path(repo, "REVERT_HEAD")?.exists() {
        return Ok(Some(GitInProgressState::Revert));
    }
    if git_bookkeeping_path(repo, "rebase-merge")?.exists()
        || git_bookkeeping_path(repo, "rebase-apply")?.exists()
    {
        return Ok(Some(GitInProgressState::Rebase));
    }
    Ok(None)
}

fn git_has_unmerged_paths(repo: &Path) -> Result<bool, String> {
    let listing = run_git(repo, &["ls-files", "--unmerged"])?;
    Ok(!listing.trim().is_empty())
}

/// The part of merging an isolated task's branch into the main repository that needs no
/// `AppHandle`, so it can be exercised directly in tests.
fn merge_task_branch_into(main_repo: &Path, task_branch: &str, main_branch: &str) -> Result<String, String> {
    if let Some(state) = git_in_progress_state(main_repo)? {
        return Err(format!(
            "主仓库存在{}，请先在主仓库处理完成后再合并任务分支。",
            state.label()
        ));
    }
    if git_has_unmerged_paths(main_repo)? {
        return Err("主仓库存在未解决的冲突文件，请先在主仓库处理完成后再合并任务分支。".to_string());
    }

    let merge_res = run_git_args(
        main_repo,
        &[
            "merge".to_string(),
            "--no-ff".to_string(),
            "-m".to_string(),
            format!("Merge {task_branch}"),
            task_branch.to_string(),
        ],
    );
    match merge_res {
        Ok(_) => Ok(format!("已将 {task_branch} 合并到 {main_branch}。")),
        Err(err) => {
            // Only abort a merge our own command just started; a failure that leaves no
            // MERGE_HEAD (e.g. local changes would be overwritten) created no state to abort.
            if git_in_progress_state(main_repo)?.is_some() {
                let _ = run_git(main_repo, &["merge", "--abort"]);
                Err(format!("合并到 {main_branch} 时出现冲突（已自动中止，未破坏主分支）：{err}"))
            } else {
                Err(format!("合并到 {main_branch} 失败：{err}"))
            }
        }
    }
}

#[tauri::command(async)]
fn merge_task_worktree(
    app: tauri::AppHandle,
    cwd: String,
    cleanup: bool,
) -> Result<String, String> {
    ensure_isolated_task_worktree(&task_worktrees_root(&app)?, &cwd)?;
    let worktree = git_repository_root(&cwd)?;
    let status = run_git(&worktree, &["status", "--porcelain"])?;
    if !status.trim().is_empty() {
        return Err("隔离工作区还有未提交改动，请先点击「提交更改」再合并。".to_string());
    }
    let task_branch = run_git(&worktree, &["symbolic-ref", "--quiet", "--short", "HEAD"])?
        .trim()
        .to_string();
    let main_repo = primary_git_worktree(&worktree)?;
    if main_repo == worktree {
        return Err("当前目录已经是主仓库，无需合并隔离工作树。".to_string());
    }
    let main_branch = run_git(&main_repo, &["symbolic-ref", "--quiet", "--short", "HEAD"])
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "主分支".to_string());

    let merge_message = merge_task_branch_into(&main_repo, &task_branch, &main_branch)?;

    if cleanup {
        let _ = run_git_args(
            &main_repo,
            &[
                "worktree".to_string(),
                "remove".to_string(),
                worktree.to_string_lossy().into_owned(),
            ],
        );
        let _ = run_git_args(&main_repo, &["branch".to_string(), "-d".to_string(), task_branch.clone()]);
        return Ok(format!("已将 {task_branch} 合并到 {main_branch} 并清理隔离工作区。"));
    }

    Ok(merge_message)
}

#[tauri::command(async)]
fn remove_task_worktree(app: tauri::AppHandle, cwd: String) -> Result<(), String> {
    ensure_isolated_task_worktree(&task_worktrees_root(&app)?, &cwd)?;
    let worktree = git_repository_root(&cwd)?;
    let task_branch = run_git(&worktree, &["symbolic-ref", "--quiet", "--short", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string());
    let main_repo = primary_git_worktree(&worktree)?;
    if main_repo == worktree {
        return Err("不能删除主仓库目录".to_string());
    }
    run_git_args(
        &main_repo,
        &[
            "worktree".to_string(),
            "remove".to_string(),
            "--force".to_string(),
            worktree.to_string_lossy().into_owned(),
        ],
    )?;
    if let Some(branch) = task_branch {
        let _ = run_git_args(&main_repo, &["branch".to_string(), "-d".to_string(), branch]);
    }
    Ok(())
}

const WORKSPACE_COMMAND_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120);

#[tauri::command]
async fn run_workspace_command(cwd: String, command: String) -> Result<WorkspaceCommandOutput, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use std::process::{Command, Stdio};
        let trimmed = command.trim();
        if trimmed.is_empty() {
            return Err("请输入要执行的命令".to_string());
        }
        let dir = validate_existing_directory(&cwd)?;
        let started = std::time::Instant::now();
        #[cfg(target_os = "windows")]
        let mut cmd = {
            let mut c = Command::new("cmd");
            c.args(["/C", trimmed]);
            c
        };
        #[cfg(not(target_os = "windows"))]
        let mut cmd = {
            use std::os::unix::process::CommandExt;
            let shell = if Path::new("/bin/zsh").is_file() { "/bin/zsh" } else { "/bin/sh" };
            let mut c = Command::new(shell);
            c.args(["-lc", trimmed]);
            c.process_group(0);
            c
        };

        if let Ok(search_path) = agent_cli::tool_search_path_sync() {
            if !search_path.is_empty() {
                cmd.env("PATH", &search_path);
            }
        }
        let mut child = cmd
            .current_dir(&dir)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| format!("执行命令失败：{error}"))?;
        let pid = child.id();
        let stdout_pipe = child.stdout.take();
        let stderr_pipe = child.stderr.take();
        let out_thread = std::thread::spawn(move || {
            let mut buf = String::new();
            if let Some(pipe) = stdout_pipe {
                drain_terminal_pipe(pipe, 256 * 1024, |chunk, truncated| {
                    if truncated {
                        buf.push_str("\n…（输出过长，已截断至 256 KB）");
                    } else {
                        buf.push_str(&chunk);
                    }
                });
            }
            buf
        });
        let err_thread = std::thread::spawn(move || {
            let mut buf = String::new();
            if let Some(pipe) = stderr_pipe {
                drain_terminal_pipe(pipe, 256 * 1024, |chunk, truncated| {
                    if truncated {
                        buf.push_str("\n…（输出过长，已截断至 256 KB）");
                    } else {
                        buf.push_str(&chunk);
                    }
                });
            }
            buf
        });

        let mut timed_out = false;
        let status = loop {
            match child.try_wait().map_err(|error| format!("等待命令失败：{error}"))? {
                Some(status) => break Some(status),
                None if started.elapsed() >= WORKSPACE_COMMAND_TIMEOUT => {
                    timed_out = true;
                    send_terminal_term(pid);
                    std::thread::sleep(std::time::Duration::from_millis(300));
                    if terminal_process_alive(pid) {
                        send_terminal_kill(pid);
                    }
                    let _ = child.wait();
                    break None;
                }
                None => std::thread::sleep(std::time::Duration::from_millis(40)),
            }
        };
        let stdout = out_thread.join().unwrap_or_default();
        let mut stderr = err_thread.join().unwrap_or_default();
        if timed_out {
            if !stderr.is_empty() && !stderr.ends_with('\n') {
                stderr.push('\n');
            }
            stderr.push_str("命令执行超时（120 秒），已自动终止。");
        }

        Ok(WorkspaceCommandOutput {
            stdout,
            stderr,
            exit_code: status.and_then(|s| s.code()).unwrap_or(-1),
            duration_ms: started.elapsed().as_millis() as u64,
            cwd: dir.to_string_lossy().into_owned(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Default)]
struct TerminalRuns(std::sync::Mutex<std::collections::HashMap<String, u32>>);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalOutputEvent {
    run_id: String,
    stream: &'static str,
    chunk: String,
    truncated: bool,
}

/// Reads a child process pipe line-by-line and calls `emit(chunk, truncated)` for each line, using
/// `read_until` + lossy UTF-8 decoding (not `read_line`) so a non-UTF-8 byte or a multi-byte
/// character split across read chunks never aborts the loop. Once accumulated bytes cross `cap`,
/// further lines are still read (so the pipe keeps draining and the child never blocks on a full
/// pipe buffer) but are no longer emitted; `emit` is called exactly once more at that point with
/// `truncated = true` so the caller can show a one-time notice.
fn drain_terminal_pipe<R: std::io::Read>(pipe: R, cap: usize, mut emit: impl FnMut(String, bool)) {
    use std::io::BufRead;
    let mut reader = std::io::BufReader::new(pipe);
    let mut buf: Vec<u8> = Vec::new();
    let mut total = 0usize;
    let mut notified = false;
    loop {
        buf.clear();
        let n = match reader.read_until(b'\n', &mut buf) {
            Ok(n) => n,
            Err(_) => break,
        };
        if n == 0 {
            break;
        }
        total += n;
        if total <= cap {
            emit(String::from_utf8_lossy(&buf).into_owned(), false);
        } else if !notified {
            notified = true;
            emit(String::new(), true);
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalExitEvent {
    run_id: String,
    exit_code: i32,
    duration_ms: u64,
}

#[tauri::command(async)]
fn start_workspace_command(
    app: tauri::AppHandle,
    runs: tauri::State<'_, TerminalRuns>,
    run_id: String,
    cwd: String,
    command: String,
) -> Result<(), String> {
    use std::process::{Command, Stdio};
    use tauri::Emitter;

    let trimmed = command.trim();
    if trimmed.is_empty() {
        return Err("请输入要执行的命令".to_string());
    }
    let dir = validate_existing_directory(&cwd)?;
    let started = std::time::Instant::now();

    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = Command::new("cmd");
        c.args(["/C", trimmed]);
        c
    };
    #[cfg(not(target_os = "windows"))]
    let mut cmd = {
        use std::os::unix::process::CommandExt;
        let shell = if Path::new("/bin/zsh").is_file() { "/bin/zsh" } else { "/bin/sh" };
        let mut c = Command::new(shell);
        c.args(["-lc", trimmed]);
        // Put the child in its own process group so cancel kills spawned sub-processes too.
        c.process_group(0);
        c
    };

    if let Ok(search_path) = agent_cli::tool_search_path_sync() {
        if !search_path.is_empty() {
            cmd.env("PATH", &search_path);
        }
    }

    {
        let map = runs.0.lock().unwrap_or_else(|e| e.into_inner());
        if map.contains_key(&run_id) {
            return Err("该终端命令 ID 已在运行中".to_string());
        }
    }

    let mut child = cmd
        .current_dir(&dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("启动命令失败：{error}"))?;

    let pid = child.id();
    {
        let mut map = runs.0.lock().unwrap_or_else(|e| e.into_inner());
        map.insert(run_id.clone(), pid);
    }

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let app_out = app.clone();
    let id_out = run_id.clone();
    let out_thread = std::thread::spawn(move || {
        if let Some(pipe) = stdout {
            drain_terminal_pipe(pipe, 256 * 1024, |chunk, truncated| {
                let _ = app_out.emit("terminal_output", TerminalOutputEvent {
                    run_id: id_out.clone(),
                    stream: "stdout",
                    chunk,
                    truncated,
                });
            });
        }
    });

    let app_err = app.clone();
    let id_err = run_id.clone();
    let err_thread = std::thread::spawn(move || {
        if let Some(pipe) = stderr {
            drain_terminal_pipe(pipe, 256 * 1024, |chunk, truncated| {
                let _ = app_err.emit("terminal_output", TerminalOutputEvent {
                    run_id: id_err.clone(),
                    stream: "stderr",
                    chunk,
                    truncated,
                });
            });
        }
    });

    let app_wait = app.clone();
    let id_wait = run_id;
    std::thread::spawn(move || {
        let status = child.wait().ok();
        let _ = out_thread.join();
        let _ = err_thread.join();
        if let Some(state) = app_wait.try_state::<TerminalRuns>() {
            if let Ok(mut map) = state.0.lock() {
                map.remove(&id_wait);
            }
        }
        let _ = app_wait.emit("terminal_exit", TerminalExitEvent {
            run_id: id_wait,
            exit_code: status.and_then(|s| s.code()).unwrap_or(-1),
            duration_ms: started.elapsed().as_millis() as u64,
        });
    });

    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn unix_kill_group(pid: u32, signal: i32) -> i32 {
    unsafe extern "C" {
        fn kill(pid: i32, sig: i32) -> i32;
    }
    let Ok(pgid) = i32::try_from(pid) else { return -1 };
    if pgid <= 0 {
        return -1;
    }
    unsafe { kill(-pgid, signal) }
}

/// Sends TERM to a terminal-run child process and its process group (it was spawned with
/// `process_group(0)` on Unix).
fn send_terminal_term(pid: u32) {
    #[cfg(not(target_os = "windows"))]
    {
        const SIGTERM: i32 = 15;
        let _ = unix_kill_group(pid, SIGTERM);
    }
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T"])
            .status();
    }
}

/// Force-kills a terminal-run child process and its process group.
fn send_terminal_kill(pid: u32) {
    #[cfg(not(target_os = "windows"))]
    {
        const SIGKILL: i32 = 9;
        let _ = unix_kill_group(pid, SIGKILL);
    }
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .status();
    }
}

/// Whether a process with this pid is still alive. Used only to decide whether TERM needs to be
/// escalated to KILL — never to make correctness decisions beyond that.
fn terminal_process_alive(pid: u32) -> bool {
    #[cfg(not(target_os = "windows"))]
    {
        // `pid` is the process GROUP leader (it was spawned with `process_group(0)`). Sending
        // signal 0 to `-pid` succeeds as long as any process in the group still exists (or
        // returns EPERM if owned by another user).
        if unix_kill_group(pid, 0) == 0 {
            return true;
        }
        std::io::Error::last_os_error().raw_os_error() == Some(1)
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("tasklist")
            .args(["/FI", &format!("PID eq {pid}"), "/NH"])
            .output()
            .map(|output| String::from_utf8_lossy(&output.stdout).contains(&pid.to_string()))
            .unwrap_or(false)
    }
}

/// Terminates a terminal-run child process (and its process group): sends TERM, waits briefly
/// for it to exit on its own, then escalates to KILL if it is still alive — some commands trap
/// or ignore TERM, so a single signal cannot be relied on to actually stop them. Used both to
/// cancel a single run and (via `kill_all_terminal_runs`) to make sure no app-started terminal
/// command keeps running after the app itself exits.
fn kill_terminal_process(pid: u32) {
    send_terminal_term(pid);
    for _ in 0..5 {
        if !terminal_process_alive(pid) {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    if terminal_process_alive(pid) {
        send_terminal_kill(pid);
    }
}

/// Sends TERM and, if needed, escalates to KILL for a single tracked run, without removing its
/// `TerminalRuns` entry — that only happens once `start_workspace_command`'s wait thread observes
/// the process actually exit, so app-exit cleanup can still reach a process Stop could not yet
/// terminate (e.g. while TERM is still pending or being escalated to KILL on a background thread).
fn cancel_terminal_run(runs: &TerminalRuns, run_id: &str) {
    let pid = runs.0.lock().ok().and_then(|map| map.get(run_id).copied());
    if let Some(pid) = pid {
        std::thread::spawn(move || kill_terminal_process(pid));
    }
}

#[tauri::command(async)]
fn cancel_workspace_command(runs: tauri::State<'_, TerminalRuns>, run_id: String) -> Result<(), String> {
    cancel_terminal_run(&runs, &run_id);
    Ok(())
}

/// Terminates every still-running built-in terminal command (and its process group) this app
/// started, so none of them outlive the app itself. Only PIDs recorded in `TerminalRuns` —
/// processes this app spawned via `start_workspace_command` — are ever targeted. Sends TERM to
/// all of them up front and waits for up to ~1 second in total (not per process, however many are
/// tracked) before escalating to KILL for whichever are still alive, so a command that traps or
/// ignores TERM never makes app exit hang.
fn kill_all_terminal_runs(runs: &TerminalRuns) {
    let pids: Vec<u32> = match runs.0.lock() {
        Ok(mut map) => map.drain().map(|(_, pid)| pid).collect(),
        Err(_) => return,
    };
    if pids.is_empty() {
        return;
    }
    for &pid in &pids {
        send_terminal_term(pid);
    }
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(1000);
    let mut remaining: Vec<u32> = pids;
    while std::time::Instant::now() < deadline && !remaining.is_empty() {
        std::thread::sleep(std::time::Duration::from_millis(100));
        remaining.retain(|&pid| terminal_process_alive(pid));
    }
    for &pid in &remaining {
        if terminal_process_alive(pid) {
            send_terminal_kill(pid);
        }
    }
}

#[tauri::command(async)]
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

#[tauri::command(async)]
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

const MAX_READ_FILE_BYTES: u64 = 10 * 1024 * 1024;

#[tauri::command]
async fn read_file(cwd: String, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let full_path = resolve_existing_workspace_path(&cwd, &path)?;
        let len = full_path
            .metadata()
            .map_err(|error| format!("Failed to read {}: {}", full_path.display(), error))?
            .len();
        if len > MAX_READ_FILE_BYTES {
            return Err("文件超过 10MB，无法在内置编辑器中打开".to_string());
        }
        std::fs::read_to_string(&full_path)
            .map_err(|error| format!("Failed to read {}: {}", full_path.display(), error))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn write_file(cwd: String, path: String, content: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let full_path = resolve_writable_workspace_path(&cwd, &path)?;
        if let Some(parent) = full_path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        std::fs::write(&full_path, &content)
            .map_err(|error| format!("Failed to write {}: {}", full_path.display(), error))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(serde::Serialize)]
struct ReferencedFile {
    path: String,
    content: String,
}

const MAX_PREVIEW_BYTES: u64 = 2 * 1024 * 1024;

#[tauri::command]
async fn read_referenced_file(cwd: String, path: String) -> Result<ReferencedFile, String> {
    tauri::async_runtime::spawn_blocking(move || {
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
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn search_workspace_files(cwd: String, query: String, limit: Option<usize>) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = validate_existing_directory(&cwd)?;
        let max_results = limit.unwrap_or(18).clamp(1, 50);
        Ok(find_workspace_files(&root, &query, max_results))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn find_workspace_files(root: &Path, raw_query: &str, max_results: usize) -> Vec<String> {
    use std::collections::VecDeque;

    let tokens: Vec<String> = raw_query
        .trim()
        .to_lowercase()
        .split_whitespace()
        .map(str::to_string)
        .collect();
    let needle = tokens.join(" ");

    let mut queue = VecDeque::new();
    queue.push_back(root.to_path_buf());
    let mut visited = 0usize;
    const MAX_ENTRIES: usize = 25_000;
    let mut matches: Vec<(u8, usize, usize, String)> = Vec::new();

    while let Some(dir) = queue.pop_front() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            visited += 1;
            if visited > MAX_ENTRIES {
                break;
            }
            let path = entry.path();
            let Ok(ft) = entry.file_type() else { continue };
            let name = entry.file_name().to_string_lossy().into_owned();
            if ft.is_dir() {
                if name.starts_with('.') || EDITOR_SEARCH_IGNORED_DIRS.iter().any(|ignored| *ignored == name) {
                    continue;
                }
                if let Ok(rel)=path.strip_prefix(root) {
                    let folder=format!("{}/",rel.to_string_lossy().replace('\\',"/"));
                    let lower=folder.to_lowercase();
                    if !tokens.is_empty() && tokens.iter().all(|tok|lower.contains(tok)){
                        matches.push((if name.to_lowercase().starts_with(&needle){0}else{2},name.len(),folder.len(),folder));
                    }
                }
                queue.push_back(path);
                continue;
            }
            if !ft.is_file() || name == ".DS_Store" {
                continue;
            }
            let Ok(rel) = path.strip_prefix(root) else { continue };
            let rel_str = rel.to_string_lossy().replace('\\', "/");
            let rel_lower = rel_str.to_lowercase();
            let name_lower = name.to_lowercase();

            if !tokens.is_empty() && !tokens.iter().all(|tok| rel_lower.contains(tok)) {
                continue;
            }
            let rank = if needle.is_empty() {
                1u8
            } else if name_lower.starts_with(&needle) {
                0u8
            } else if name_lower.contains(&needle) {
                1u8
            } else {
                2u8
            };
            let depth = rel_str.matches('/').count();
            matches.push((rank, depth, rel_str.len(), rel_str));
        }
        if visited > MAX_ENTRIES {
            break;
        }
    }

    matches.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)).then(a.2.cmp(&b.2)).then(a.3.cmp(&b.3)));
    matches.into_iter().take(max_results).map(|(_, _, _, p)| p).collect()
}

#[tauri::command]
async fn open_in_editor(
    cwd: String,
    path: String,
    line: Option<u32>,
    column: Option<u32>,
    app: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let target = resolve_editor_target_path(&cwd, &path)?
            .canonicalize()
            .map_err(|error| format!("无法访问文件：{error}"))?;
        if !cwd.trim().is_empty() {
            let root = validate_existing_directory(&cwd)?;
            if !target.starts_with(&root) {
                return Err("只能在编辑器中打开当前项目目录内的文件".to_string());
            }
        }
        launch_file_in_editor(&target, line, column, app.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn validate_existing_directory(cwd: &str) -> Result<PathBuf, String> {
    let trimmed = cwd.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
        return Err("目录路径无效".to_string());
    }
    let path = PathBuf::from(trimmed);
    if !path.is_dir() {
        return Err(format!("目录不存在：{trimmed}"));
    }
    path.canonicalize().map_err(|error| format!("无法访问目录：{error}"))
}

#[cfg(target_os = "macos")]
fn macos_terminal_app_name(app: Option<&str>) -> &'static str {
    match app.unwrap_or("auto") {
        "iterm" => "iTerm",
        "warp" => "Warp",
        "ghostty" => "Ghostty",
        _ => "Terminal",
    }
}

#[tauri::command(async)]
fn open_in_terminal(cwd: String, app: Option<String>) -> Result<(), String> {
    use std::process::{Command, Stdio};
    let dir = validate_existing_directory(&cwd)?;
    #[cfg(target_os = "macos")]
    {
        let app_name = macos_terminal_app_name(app.as_deref());
        let status = Command::new("/usr/bin/open")
            .args(["-a", app_name])
            .arg(&dir)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map_err(|error| format!("无法打开终端（{app_name}）：{error}"))?;
        if status.success() {
            return Ok(());
        }
        Err(format!("未找到或无法打开终端应用：{app_name}"))
    }
    #[cfg(target_os = "windows")]
    {
        let _ = app;
        Command::new("cmd")
            .args(["/C", "start", "cmd", "/K"])
            .current_dir(&dir)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| format!("无法打开终端：{error}"))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = app;
        for bin in ["x-terminal-emulator", "gnome-terminal", "konsole", "xterm"] {
            if Command::new(bin)
                .current_dir(&dir)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .is_ok()
            {
                return Ok(());
            }
        }
        Err("未找到可用的本地终端应用".to_string())
    }
}

fn editor_goto_spec(file: &Path, line: Option<u32>, column: Option<u32>) -> String {
    let base = file.to_string_lossy().into_owned();
    match (line.filter(|l| *l > 0), column.filter(|c| *c > 0)) {
        (Some(l), Some(c)) => format!("{base}:{l}:{c}"),
        (Some(l), None) => format!("{base}:{l}"),
        _ => base,
    }
}

fn launch_cli_editor(bin: &str, args: &[String]) -> bool {
    use std::process::{Command, Stdio};
    match Command::new(bin)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    {
        Ok(mut child) => {
            std::thread::spawn(move || {
                let _ = child.wait();
            });
            true
        }
        Err(_) => false,
    }
}

fn launch_file_in_editor(file: &Path, line: Option<u32>, column: Option<u32>, app: Option<&str>) -> Result<(), String> {
    let preference = app.unwrap_or("auto");
    match preference {
        "cursor" => {
            if launch_cli_editor("cursor", &["--goto".into(), editor_goto_spec(file, line, column)]) {
                return Ok(());
            }
            #[cfg(target_os = "macos")]
            if open_with_macos_app("Cursor", file) {
                return Ok(());
            }
            Err("未找到 Cursor，请确认已安装或配置 cursor 命令".to_string())
        }
        "vscode" => {
            if launch_cli_editor("code", &["--goto".into(), editor_goto_spec(file, line, column)]) {
                return Ok(());
            }
            #[cfg(target_os = "macos")]
            if open_with_macos_app("Visual Studio Code", file) {
                return Ok(());
            }
            Err("未找到 Visual Studio Code，请确认已安装或配置 code 命令".to_string())
        }
        "zed" => {
            if launch_cli_editor("zed", &[editor_goto_spec(file, line, column)]) {
                return Ok(());
            }
            #[cfg(target_os = "macos")]
            if open_with_macos_app("Zed", file) {
                return Ok(());
            }
            Err("未找到 Zed，请确认已安装或配置 zed 命令".to_string())
        }
        "idea" => launch_in_idea(file, line, column),
        _ => {
            if launch_in_idea(file, line, column).is_ok() {
                return Ok(());
            }
            if launch_cli_editor("cursor", &["--goto".into(), editor_goto_spec(file, line, column)])
                || launch_cli_editor("code", &["--goto".into(), editor_goto_spec(file, line, column)])
                || launch_cli_editor("zed", &[editor_goto_spec(file, line, column)])
            {
                return Ok(());
            }
            #[cfg(target_os = "macos")]
            for app_name in ["Cursor", "Visual Studio Code", "Zed"] {
                if open_with_macos_app(app_name, file) {
                    return Ok(());
                }
            }
            Err("未找到本地代码编辑器（IDEA / Cursor / VS Code / Zed）".to_string())
        }
    }
}

#[cfg(target_os = "macos")]
fn open_with_macos_app(app_name: &str, target: &Path) -> bool {
    use std::process::{Command, Stdio};
    Command::new("/usr/bin/open")
        .args(["-a", app_name])
        .arg(target)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}

#[tauri::command(async)]
fn open_directory(cwd: String, target: Option<String>, app: Option<String>) -> Result<(), String> {
    use std::process::{Command, Stdio};
    let dir = validate_existing_directory(&cwd)?;
    if target.as_deref() == Some("editor") {
        let dir_arg = dir.to_string_lossy().into_owned();
        match app.as_deref().unwrap_or("auto") {
            "idea" => {
                if let Some(cli) = find_idea_cli() {
                    if launch_cli_editor(cli.to_string_lossy().as_ref(), &[dir_arg]) {
                        return Ok(());
                    }
                }
                #[cfg(target_os = "macos")]
                for app_name in ["IntelliJ IDEA", "IntelliJ IDEA Ultimate", "IntelliJ IDEA CE"] {
                    if open_with_macos_app(app_name, &dir) {
                        return Ok(());
                    }
                }
                return Err("未找到 IntelliJ IDEA".to_string());
            }
            "cursor" => {
                if launch_cli_editor("cursor", &[dir_arg]) {
                    return Ok(());
                }
                #[cfg(target_os = "macos")]
                if open_with_macos_app("Cursor", &dir) {
                    return Ok(());
                }
                return Err("未找到 Cursor".to_string());
            }
            "vscode" => {
                if launch_cli_editor("code", &[dir_arg]) {
                    return Ok(());
                }
                #[cfg(target_os = "macos")]
                if open_with_macos_app("Visual Studio Code", &dir) {
                    return Ok(());
                }
                return Err("未找到 Visual Studio Code".to_string());
            }
            "zed" => {
                if launch_cli_editor("zed", &[dir_arg]) {
                    return Ok(());
                }
                #[cfg(target_os = "macos")]
                if open_with_macos_app("Zed", &dir) {
                    return Ok(());
                }
                return Err("未找到 Zed".to_string());
            }
            _ => {
                if let Some(cli) = find_idea_cli() {
                    if launch_cli_editor(cli.to_string_lossy().as_ref(), std::slice::from_ref(&dir_arg)) {
                        return Ok(());
                    }
                }
                #[cfg(target_os = "macos")]
                for app_name in [
                    "IntelliJ IDEA",
                    "IntelliJ IDEA Ultimate",
                    "IntelliJ IDEA CE",
                    "Cursor",
                    "Visual Studio Code",
                    "Zed",
                ] {
                    if open_with_macos_app(app_name, &dir) {
                        return Ok(());
                    }
                }
                for bin in ["cursor", "code", "zed"] {
                    if launch_cli_editor(bin, std::slice::from_ref(&dir_arg)) {
                        return Ok(());
                    }
                }
                return Err("未找到本地代码编辑器（IDEA / Cursor / VS Code / Zed）".to_string());
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        let status = Command::new("/usr/bin/open")
            .arg(&dir)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map_err(|error| format!("无法打开访达：{error}"))?;
        if status.success() {
            Ok(())
        } else {
            Err("无法在访达中打开目录".to_string())
        }
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(&dir)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| format!("无法打开资源管理器：{error}"))?;
        Ok(())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&dir)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| format!("无法打开文件管理器：{error}"))?;
        Ok(())
    }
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

#[tauri::command(async)]
fn reveal_skill(path: String) -> Result<(), String> {
    reveal_in_finder(skill_file(&path)?)
}

#[tauri::command(async)]
fn reveal_project_file(cwd: String, path: String) -> Result<(), String> {
    reveal_in_finder(PathBuf::from(project_file_path(cwd, path)?))
}

#[tauri::command(async)]
fn project_file_path(cwd: String, path: String) -> Result<String, String> {
    let root = validate_existing_directory(&cwd)?;
    let target = resolve_editor_target_path(&cwd, &path)?.canonicalize().map_err(|e| e.to_string())?;
    if !target.starts_with(&root) || !target.is_file() {
        return Err("只能在访达中显示当前项目中的文件".into());
    }
    Ok(target.to_string_lossy().into_owned())
}

fn reveal_in_finder(target: PathBuf) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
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
    #[cfg(target_os = "windows")]
    {
        let mut child = std::process::Command::new("explorer")
            .arg(format!("/select,{}", target.to_string_lossy()))
            .spawn()
            .map_err(|error| format!("无法打开资源管理器：{error}"))?;
        std::thread::spawn(move || { let _ = child.wait(); });
        Ok(())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let parent = target.parent().unwrap_or(&target);
        let mut child = std::process::Command::new("xdg-open")
            .arg(parent)
            .spawn()
            .map_err(|error| format!("无法打开文件管理器：{error}"))?;
        std::thread::spawn(move || { let _ = child.wait(); });
        Ok(())
    }
}

#[tauri::command(async)]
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
    let file_arg = file.to_string_lossy().into_owned();
    if file_arg.starts_with('-') {
        args.push("--".to_string());
    }
    args.push(file_arg);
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
        let mut child = Command::new(&cli)
            .args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| format!("启动 IntelliJ IDEA 失败：{error}"))?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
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

fn single_hunk(diff: &str, index: usize) -> Result<String, String> {
    let offsets: Vec<_> = diff.match_indices("\n@@ ").map(|(i,_)| i+1).collect();
    let start = *offsets.get(index).ok_or("未找到变更段")?;
    let end = offsets.get(index+1).copied().unwrap_or(diff.len());
    if diff.contains("\ndiff --git ") || diff.contains("\nold mode ") || diff.contains("\nnew file mode ") || diff.contains("\ndeleted file mode ") || diff.contains("\nrename from ") {
        return Err("仅支持普通文本修改".into());
    }
    Ok(format!("{}{}", &diff[..offsets[0]], &diff[start..end]))
}

#[tauri::command]
async fn review_hunk(cwd: String, path: String, expected: String, index: usize, action: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Write;
        use std::process::{Command, Stdio};
        validate_git_relative_path(&path)?;
        let root = git_repository_root(&cwd)?;
        let mut cmd = Command::new("git");
        cmd.current_dir(&root).args(["--literal-pathspecs", "diff", "--no-ext-diff", "--no-textconv"]);
        if action == "unstage" {
            cmd.arg("--cached");
        }
        let out = cmd.args(["--", &path]).output().map_err(|e| e.to_string())?;
        if !out.status.success() || out.stdout != expected.as_bytes() {
            return Err("差异已变化，请刷新后重试".into());
        }
        let patch = single_hunk(&expected, index)?;
        let mut apply = Command::new("git");
        apply.current_dir(&root).args(["apply", "--whitespace=nowarn"]);
        match action.as_str() {
            "stage" => { apply.arg("--cached"); }
            "unstage" => { apply.args(["--cached", "--reverse"]); }
            "discard" => { apply.arg("--reverse"); }
            _ => return Err("未知操作".into()),
        }
        let mut child = apply.stdin(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
        let mut stdin = child.stdin.take().ok_or_else(|| "无法打开 git stdin".to_string())?;
        let writer = std::thread::spawn(move || stdin.write_all(patch.as_bytes()));
        let result = child.wait_with_output().map_err(|e| e.to_string())?;
        let written = writer.join().map_err(|_| "写入补丁线程失败".to_string())?;
        written.map_err(|e| e.to_string())?;
        if !result.status.success() {
            return Err(String::from_utf8_lossy(&result.stderr).to_string());
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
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
        let allowed = diff_allowed_statuses(args);
        if args.first() == Some(&"diff") {
            let mut normalized = Vec::with_capacity(args.len() + 3);
            normalized.push("--literal-pathspecs");
            normalized.push("diff");
            normalized.push("--no-ext-diff");
            normalized.push("--no-textconv");
            normalized.extend_from_slice(&args[1..]);
            run_git_with_allowed_statuses(repository, &normalized, allowed)
        } else {
            run_git_with_allowed_statuses(repository, args, allowed)
        }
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

#[tauri::command]
async fn peek_file(cwd: String, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Read;
        let full = resolve_existing_workspace_path(&cwd, &path)?;
        if !full.is_file() {
            return Err("无法预览".into());
        }
        let mut bytes = Vec::new();
        std::fs::File::open(full)
            .map_err(|e| e.to_string())?
            .take(4096)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        if bytes.contains(&0) {
            return Err("二进制文件".into());
        }
        Ok(String::from_utf8_lossy(&bytes).lines().take(12).collect::<Vec<_>>().join("\n"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn maintain_db(app: tauri::AppHandle) -> Result<(), String> {
    let path = settings_db_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        if !path.exists() {
            return Ok(());
        }
        let backup = path.with_extension("daily.sqlite");
        if backup
            .metadata()
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|d| d.as_secs() < 86400)
        {
            return Ok(());
        }
        let db = rusqlite::Connection::open(&path).map_err(|e| e.to_string())?;
        db.busy_timeout(std::time::Duration::from_secs(5)).map_err(|e| e.to_string())?;
        db.execute_batch("PRAGMA optimize;").map_err(|e| e.to_string())?;
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let temp = path.with_extension(format!("{}-{nanos}.partial", std::process::id()));
        if let Err(e) = db.execute("VACUUM INTO ?1", [temp.to_string_lossy().as_ref()]) {
            let _ = std::fs::remove_file(&temp);
            return Err(e.to_string());
        }
        std::fs::rename(&temp, backup).map_err(|e| {
            let _ = std::fs::remove_file(&temp);
            e.to_string()
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

fn codex_home() -> Option<std::path::PathBuf> {
    use std::{env, path::PathBuf};
    env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|h| PathBuf::from(h).join(".codex")))
}

#[tauri::command]
async fn codex_config_model() -> Option<String> {
    tauri::async_runtime::spawn_blocking(|| {
        let config = std::fs::read_to_string(codex_home()?.join("config.toml"))
            .ok()?
            .parse::<toml::Table>()
            .ok()?;
        Some(config.get("model")?.as_str()?.to_owned())
    })
    .await
    .ok()?
}

#[tauri::command]
async fn codex_model_list() -> Option<Vec<String>> {
    tauri::async_runtime::spawn_blocking(|| {
        let bytes = std::fs::read(codex_home()?.join("models_cache.json")).ok()?;
        let cache: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
        Some(
            cache
                .get("models")?
                .as_array()?
                .iter()
                .filter(|m| m["visibility"] == "list")
                .filter_map(|m| m["slug"].as_str().map(str::to_owned))
                .collect(),
        )
    })
    .await
    .ok()?
}


pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .manage(agent_cli::Runs::default())
        .manage(agy::Agy::default())
        .manage(TerminalRuns::default())
        .setup(|app| {
            #[cfg(target_os="macos")]
            if let Err(e)=menu_status::setup(app) { eprintln!("Botyard menu: {e}"); }
            let handle = app.handle().clone();
            std::thread::spawn(move || prune_unused_attachments(&handle));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            menu_status::open_companion,menu_status::show_main,menu_status::hide_main,
            maintain_db,peek_file,
            menu_status::menu_status,
            menu_status::wake_binding,
            save_chat_export,
            agent_cli::detect_agent_clis,
            agent_cli::tool_search_path,
            agent_cli::run_codex_stream,
            agent_cli::cancel_codex_run,
            load_run_settings,
            save_run_settings,
            load_workspace_state,
            save_workspace_state,
            current_git_branch,
            load_git_diff_summary,
            load_git_change_marks,
            review_hunk,
            load_git_file_patch,
            create_task_worktree,
            team_git::team_base, team_git::team_snapshot, team_git::team_patch,
            team_checks::team_check, team_checks::cancel_team_check, team_checks::team_diff,
            checkpoint::begin_checkpoint,
            checkpoint::finish_checkpoint,
            checkpoint::restore_checkpoint,
            restore_git_changes,
            commit_git_changes,
            merge_task_worktree,
            remove_task_worktree,
            run_workspace_command,
            start_workspace_command,
            cancel_workspace_command,
            list_directory,
            read_file,
            read_referenced_file,
            project_file_path,
            reveal_project_file,
            search_workspace_files,
            write_file,
            open_in_editor,
            open_in_terminal,
            open_directory,
            reveal_skill,
            list_system_fonts,
            save_attachment,
            list_models,
            mcp_probe::probe_mcp_server,
            codex_config_model,
            codex_model_list,
            notifications::task_notification,
            bots::bots_root,
            bots::list_bots,
            bots::save_bot,
            bots::delete_bot,
            bots::read_bot_file,
            bots::write_bot_file,
            agy::agy_start,
            agy::agy_send,
            agy::agy_stop,
            agy::agy_model_list
        ])
        .build(tauri::generate_context!())
        .expect("failed to build tauri app")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                agy::stop_on_exit(app_handle);
                if let Some(runs) = app_handle.try_state::<TerminalRuns>() {
                    kill_all_terminal_runs(&runs);
                }
            }
        });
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

        let found = tauri::async_runtime::block_on(read_referenced_file(
            root.to_string_lossy().into_owned(),
            "Deep.java".into(),
        ));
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

        let found = tauri::async_runtime::block_on(read_referenced_file(cwd.clone(), "Dialect.java".into())).unwrap();
        assert_eq!((found.path.as_str(), found.content.as_str()), ("src/db/Dialect.java", "class A {}"));
        assert!(tauri::async_runtime::block_on(read_referenced_file(cwd.clone(), "../secret.txt".into())).is_err());
        assert!(tauri::async_runtime::block_on(read_referenced_file(cwd, base.join("secret.txt").to_string_lossy().into_owned())).is_err());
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
        assert_eq!(current_git_branch(cwd.clone()).unwrap(), git(&["branch", "--show-current"]).trim());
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

    #[test]
    fn validates_directory_targets_for_terminal_and_editor() {
        let root = temp_test_dir("open-dir");
        std::fs::create_dir_all(&root).expect("create root");
        let file = root.join("readme.md");
        std::fs::write(&file, "hi").expect("write file");

        assert!(validate_existing_directory(root.to_str().unwrap()).is_ok());
        assert!(validate_existing_directory("").is_err());
        assert!(validate_existing_directory("bad\npath").is_err());
        assert!(validate_existing_directory(file.to_str().unwrap()).is_err());
        assert!(validate_existing_directory(root.join("missing").to_str().unwrap()).is_err());

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn searches_workspace_files_and_skips_ignored_dirs() {
        let root = temp_test_dir("search-files");
        std::fs::create_dir_all(root.join("src/components")).unwrap();
        std::fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        std::fs::write(root.join("src/App.tsx"), "").unwrap();
        std::fs::write(root.join("src/components/Composer.tsx"), "").unwrap();
        std::fs::write(root.join("node_modules/pkg/Composer.tsx"), "").unwrap();

        let results = find_workspace_files(&root, "composer", 10);
        assert_eq!(results, vec!["src/components/Composer.tsx".to_string()]);
        assert_eq!(
            editor_goto_spec(Path::new("/repo/a.ts"), Some(12), Some(4)),
            "/repo/a.ts:12:4"
        );
        assert_eq!(
            editor_goto_spec(Path::new("/repo/a.ts"), Some(12), None),
            "/repo/a.ts:12"
        );

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn runs_workspace_command_and_commits_git_changes() {
        let root = temp_test_dir("cmd-commit");
        std::fs::create_dir_all(&root).unwrap();
        let cwd = root.to_string_lossy().into_owned();
        run_git(&root, &["init", "-q"]).unwrap();
        run_git(&root, &["config", "user.email", "test@example.invalid"]).unwrap();
        run_git(&root, &["config", "user.name", "test"]).unwrap();
        std::fs::write(root.join("hello.txt"), "hello\n").unwrap();

        let out = tauri::async_runtime::block_on(run_workspace_command(cwd.clone(), "echo botyard-ok".into())).unwrap();
        assert_eq!(out.exit_code, 0);
        assert!(out.stdout.contains("botyard-ok"));

        let summary = commit_git_changes(cwd.clone(), "init commit".into(), vec!["hello.txt".into()]).unwrap();
        assert!(summary.contains("init commit"));
        assert!(commit_git_changes(cwd.clone(), "empty".into(), vec![]).is_err());
        assert!(commit_git_changes(cwd, "no changes left".into(), vec!["hello.txt".into()]).is_err());

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn commit_only_touches_the_listed_files_and_leaves_other_staged_changes_staged() {
        let root = temp_test_dir("commit-scoped");
        std::fs::create_dir_all(&root).unwrap();
        let cwd = root.to_string_lossy().into_owned();
        run_git(&root, &["init", "-q"]).unwrap();
        run_git(&root, &["config", "user.email", "test@example.invalid"]).unwrap();
        run_git(&root, &["config", "user.name", "test"]).unwrap();

        // First commit ever, two unrelated changes: only one is on the card.
        std::fs::write(root.join("a.txt"), "A content\n").unwrap();
        std::fs::write(root.join("b.txt"), "B content\n").unwrap();
        run_git(&root, &["add", "--", "b.txt"]).unwrap();

        let summary = commit_git_changes(cwd.clone(), "only a".into(), vec!["a.txt".into()]).unwrap();
        assert!(summary.contains("only a"));

        let status = run_git(&root, &["status", "--porcelain"]).unwrap();
        assert_eq!(status.trim(), "A  b.txt", "b.txt must stay staged, not committed");
        let head_files = run_git(&root, &["show", "--name-only", "--format=", "HEAD"]).unwrap();
        assert_eq!(head_files.trim(), "a.txt");

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn commit_handles_deletions_and_file_names_with_spaces() {
        let root = temp_test_dir("commit-delete-space");
        std::fs::create_dir_all(&root).unwrap();
        let cwd = root.to_string_lossy().into_owned();
        run_git(&root, &["init", "-q"]).unwrap();
        run_git(&root, &["config", "user.email", "test@example.invalid"]).unwrap();
        run_git(&root, &["config", "user.name", "test"]).unwrap();
        std::fs::write(root.join("gone.txt"), "to be deleted\n").unwrap();
        std::fs::write(root.join("with space.txt"), "x\n").unwrap();
        run_git(&root, &["add", "-A"]).unwrap();
        run_git(&root, &["commit", "-qm", "base"]).unwrap();

        std::fs::remove_file(root.join("gone.txt")).unwrap();
        std::fs::write(root.join("with space.txt"), "changed\n").unwrap();

        let summary = commit_git_changes(
            cwd,
            "delete and edit".into(),
            vec!["gone.txt".into(), "with space.txt".into()],
        ).unwrap();
        assert!(summary.contains("delete and edit"));
        assert_eq!(run_git(&root, &["status", "--porcelain"]).unwrap().trim(), "");
        assert!(!root.join("gone.txt").exists());

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn commit_rejects_a_path_escaping_the_repository() {
        let root = temp_test_dir("commit-escape");
        std::fs::create_dir_all(&root).unwrap();
        let cwd = root.to_string_lossy().into_owned();
        run_git(&root, &["init", "-q"]).unwrap();
        run_git(&root, &["config", "user.email", "test@example.invalid"]).unwrap();
        run_git(&root, &["config", "user.name", "test"]).unwrap();
        std::fs::write(root.join("a.txt"), "a\n").unwrap();

        assert!(commit_git_changes(cwd.clone(), "bad".into(), vec!["../escape.txt".into()]).is_err());
        assert!(commit_git_changes(cwd, "bad".into(), vec!["/etc/passwd".into()]).is_err());

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn commit_does_not_glob_match_bracketed_file_names() {
        let root = temp_test_dir("commit-glob");
        std::fs::create_dir_all(root.join("app")).unwrap();
        let cwd = root.to_string_lossy().into_owned();
        run_git(&root, &["init", "-q"]).unwrap();
        run_git(&root, &["config", "user.email", "test@example.invalid"]).unwrap();
        run_git(&root, &["config", "user.name", "test"]).unwrap();
        std::fs::write(root.join("app/[id].tsx"), "a\n").unwrap();
        std::fs::write(root.join("app/i.tsx"), "i\n").unwrap();
        run_git(&root, &["add", "-A"]).unwrap();
        run_git(&root, &["commit", "-qm", "base"]).unwrap();

        std::fs::write(root.join("app/[id].tsx"), "a2\n").unwrap();
        std::fs::write(root.join("app/i.tsx"), "i2\n").unwrap();

        let summary = commit_git_changes(cwd, "only bracket".into(), vec!["app/[id].tsx".into()]).unwrap();
        assert!(summary.contains("only bracket"));

        let status = run_git(&root, &["status", "--porcelain"]).unwrap();
        assert_eq!(status.trim_end(), " M app/i.tsx", "i.tsx must not be swept in by [id] glob matching");

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn commit_handles_an_already_staged_deletion_and_a_rename() {
        let root = temp_test_dir("commit-staged-delete-rename");
        std::fs::create_dir_all(&root).unwrap();
        let cwd = root.to_string_lossy().into_owned();
        run_git(&root, &["init", "-q"]).unwrap();
        run_git(&root, &["config", "user.email", "test@example.invalid"]).unwrap();
        run_git(&root, &["config", "user.name", "test"]).unwrap();
        std::fs::write(root.join("gone.txt"), "to be deleted\n").unwrap();
        std::fs::write(root.join("old.txt"), "to be renamed\n").unwrap();
        run_git(&root, &["add", "-A"]).unwrap();
        run_git(&root, &["commit", "-qm", "base"]).unwrap();

        // Already staged via `git rm` / `git mv` before the commit card runs `add` again.
        run_git(&root, &["rm", "-q", "gone.txt"]).unwrap();
        run_git(&root, &["mv", "old.txt", "new.txt"]).unwrap();

        let summary = commit_git_changes(
            cwd,
            "staged delete and rename".into(),
            vec!["gone.txt".into(), "old.txt".into(), "new.txt".into()],
        )
        .unwrap();
        assert!(summary.contains("staged delete and rename"));
        assert_eq!(run_git(&root, &["status", "--porcelain"]).unwrap().trim(), "");
        assert!(!root.join("gone.txt").exists());
        assert!(root.join("new.txt").exists());

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn merge_refuses_when_main_repo_has_an_unfinished_merge_with_a_hand_made_resolution() {
        let root = temp_test_dir("merge-unfinished");
        std::fs::create_dir_all(&root).unwrap();
        let git = |args: &[&str]| run_git(&root, args).unwrap();
        git(&["init", "-q", "-b", "main"]);
        git(&["config", "user.email", "test@example.invalid"]);
        git(&["config", "user.name", "test"]);
        std::fs::write(root.join("a.txt"), "base\n").unwrap();
        git(&["add", "-A"]);
        git(&["commit", "-qm", "base"]);

        git(&["checkout", "-qb", "other"]);
        std::fs::write(root.join("a.txt"), "other version\n").unwrap();
        git(&["commit", "-qam", "other change"]);

        git(&["checkout", "-q", "main"]);
        std::fs::write(root.join("a.txt"), "main diverges\n").unwrap();
        git(&["commit", "-qam", "main diverges"]);

        git(&["checkout", "-qb", "task"]);
        std::fs::write(root.join("a.txt"), "task version\n").unwrap();
        git(&["commit", "-qam", "task change"]);

        git(&["checkout", "-q", "main"]);
        // An unrelated merge is left unfinished, with the conflict already hand-resolved but not committed.
        assert!(run_git(&root, &["merge", "--no-ff", "other"]).is_err());
        std::fs::write(root.join("a.txt"), "hand-resolved\n").unwrap();
        git(&["add", "a.txt"]);
        let before_merge_head = std::fs::read(root.join(".git/MERGE_HEAD")).unwrap();

        let result = merge_task_branch_into(&root, "task", "main");
        assert!(result.is_err());
        assert!(root.join(".git/MERGE_HEAD").exists(), "unrelated merge must not be aborted");
        assert_eq!(std::fs::read(root.join(".git/MERGE_HEAD")).unwrap(), before_merge_head);
        assert_eq!(std::fs::read_to_string(root.join("a.txt")).unwrap(), "hand-resolved\n");

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn merge_aborts_only_a_conflict_it_caused_itself() {
        let root = temp_test_dir("merge-conflict");
        std::fs::create_dir_all(&root).unwrap();
        let git = |args: &[&str]| run_git(&root, args).unwrap();
        git(&["init", "-q", "-b", "main"]);
        git(&["config", "user.email", "test@example.invalid"]);
        git(&["config", "user.name", "test"]);
        std::fs::write(root.join("a.txt"), "base\n").unwrap();
        git(&["add", "-A"]);
        git(&["commit", "-qm", "base"]);

        git(&["checkout", "-qb", "task"]);
        std::fs::write(root.join("a.txt"), "task version\n").unwrap();
        git(&["commit", "-qam", "task change"]);

        git(&["checkout", "-q", "main"]);
        std::fs::write(root.join("a.txt"), "main version\n").unwrap();
        git(&["commit", "-qam", "main change"]);
        let main_head_before = run_git(&root, &["rev-parse", "HEAD"]).unwrap();

        let result = merge_task_branch_into(&root, "task", "main");
        let err = result.expect_err("conflicting merge must fail");
        assert!(err.contains("冲突"), "{err}");
        assert!(!root.join(".git/MERGE_HEAD").exists(), "the conflicted merge must be aborted");
        assert_eq!(run_git(&root, &["rev-parse", "HEAD"]).unwrap(), main_head_before);
        assert_eq!(run_git(&root, &["status", "--porcelain"]).unwrap().trim(), "");
        assert_eq!(std::fs::read_to_string(root.join("a.txt")).unwrap(), "main version\n");

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn merge_works_normally_when_nothing_is_in_progress() {
        let root = temp_test_dir("merge-normal");
        std::fs::create_dir_all(&root).unwrap();
        let git = |args: &[&str]| run_git(&root, args).unwrap();
        git(&["init", "-q", "-b", "main"]);
        git(&["config", "user.email", "test@example.invalid"]);
        git(&["config", "user.name", "test"]);
        std::fs::write(root.join("a.txt"), "base\n").unwrap();
        git(&["add", "-A"]);
        git(&["commit", "-qm", "base"]);

        git(&["checkout", "-qb", "task"]);
        std::fs::write(root.join("c.txt"), "new file\n").unwrap();
        git(&["add", "-A"]);
        git(&["commit", "-qm", "task change"]);
        git(&["checkout", "-q", "main"]);

        let message = merge_task_branch_into(&root, "task", "main").unwrap();
        assert!(message.contains("task"), "{message}");
        assert!(root.join("c.txt").exists());
        assert!(!root.join(".git/MERGE_HEAD").exists());
        assert_eq!(run_git(&root, &["status", "--porcelain"]).unwrap().trim(), "");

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

    #[test]
    fn drain_terminal_pipe_shows_a_one_time_truncation_notice_but_keeps_draining() {
        let cap = 10usize;
        // Each line is 5 bytes ("aaaa\n"); after 2 lines (10 bytes) the cap is reached, so the
        // 3rd and 4th lines must still be read (draining the pipe) but held back from `emit`.
        let data = "aaaa\naaaa\naaaa\naaaa\n".to_string();
        let cursor = std::io::Cursor::new(data.into_bytes());
        let mut emitted: Vec<(String, bool)> = Vec::new();
        drain_terminal_pipe(cursor, cap, |chunk, truncated| emitted.push((chunk, truncated)));
        assert_eq!(emitted.iter().filter(|(_, t)| !t).count(), 2, "{emitted:?}");
        assert_eq!(emitted.iter().filter(|(_, t)| *t).count(), 1, "{emitted:?}");
        assert!(matches!(emitted.last(), Some((_, true))));
    }

    #[test]
    fn drain_terminal_pipe_handles_non_utf8_bytes_without_stopping() {
        let mut data = Vec::new();
        data.extend_from_slice(b"line one\n");
        data.extend_from_slice(&[0xFF, 0xFE, b'\n']);
        data.extend_from_slice("中文行\n".as_bytes());
        let cursor = std::io::Cursor::new(data);
        let mut lines: Vec<String> = Vec::new();
        drain_terminal_pipe(cursor, 1024 * 1024, |chunk, truncated| {
            assert!(!truncated);
            lines.push(chunk);
        });
        assert_eq!(lines.len(), 3, "{lines:?}");
        assert_eq!(lines[0], "line one\n");
        assert!(lines[1].contains('\u{FFFD}'), "{:?}", lines[1]);
        assert_eq!(lines[2], "中文行\n");
    }

    #[test]
    #[cfg(not(target_os = "windows"))]
    fn kill_all_terminal_runs_terminates_every_tracked_process() {
        use std::os::unix::process::CommandExt;
        let mut child = std::process::Command::new("/bin/sh")
            .args(["-c", "sleep 30"])
            .process_group(0)
            .spawn()
            .unwrap();
        let pid = child.id();
        let runs = TerminalRuns::default();
        runs.0.lock().unwrap().insert("run-1".to_string(), pid);

        kill_all_terminal_runs(&runs);

        let mut exited = false;
        for _ in 0..50 {
            if let Ok(Some(_)) = child.try_wait() {
                exited = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert!(exited, "process should have been killed");
        assert!(runs.0.lock().unwrap().is_empty());
    }

    /// Spawns a process that actively ignores SIGTERM (not merely a shell wrapper whose child
    /// would still die from a process-group TERM) as its own process group leader, so a plain
    /// TERM can never stop it — only escalating to KILL can.
    #[cfg(not(target_os = "windows"))]
    fn spawn_term_ignoring_process() -> std::process::Child {
        use std::io::{BufRead, BufReader};
        use std::os::unix::process::CommandExt;
        use std::process::Stdio;
        let mut child = std::process::Command::new("python3")
            .args(["-c", "import signal, sys, time; signal.signal(signal.SIGTERM, signal.SIG_IGN); print('ready'); sys.stdout.flush(); time.sleep(30)"])
            .process_group(0)
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        // Wait for the handler to actually be installed before returning — otherwise a TERM sent
        // immediately after spawn can race ahead of `signal.signal(...)` and kill the process via
        // the default disposition, making the test non-deterministic.
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap()).read_line(&mut line).unwrap();
        assert_eq!(line.trim(), "ready");
        child
    }

    #[test]
    #[cfg(not(target_os = "windows"))]
    fn kill_terminal_process_escalates_to_kill_when_term_is_ignored() {
        let mut child = spawn_term_ignoring_process();
        let pid = child.id();

        let started = std::time::Instant::now();
        kill_terminal_process(pid);
        assert!(started.elapsed() < std::time::Duration::from_secs(3), "escalation took too long");

        let mut exited = false;
        for _ in 0..50 {
            if let Ok(Some(_)) = child.try_wait() {
                exited = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert!(exited, "a TERM-ignoring process should still be killed");
    }

    #[test]
    #[cfg(not(target_os = "windows"))]
    fn kill_all_terminal_runs_bounds_total_wait_regardless_of_how_many_runs_ignore_term() {
        let runs = TerminalRuns::default();
        let mut children = Vec::new();
        for i in 0..3 {
            let child = spawn_term_ignoring_process();
            runs.0.lock().unwrap().insert(format!("run-{i}"), child.id());
            children.push(child);
        }

        let started = std::time::Instant::now();
        kill_all_terminal_runs(&runs);
        // Bounded by one shared ~1s wait window, not one per tracked run.
        assert!(started.elapsed() < std::time::Duration::from_millis(2500), "wait was not bounded");

        for child in &mut children {
            let mut exited = false;
            for _ in 0..50 {
                if let Ok(Some(_)) = child.try_wait() {
                    exited = true;
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            assert!(exited, "every TERM-ignoring process should still be killed");
        }
        assert!(runs.0.lock().unwrap().is_empty());
    }

    #[test]
    #[cfg(not(target_os = "windows"))]
    fn cancel_terminal_run_keeps_the_record_until_the_process_actually_exits() {
        use std::os::unix::process::CommandExt;
        let mut child = std::process::Command::new("/bin/sh")
            .args(["-c", "sleep 30"])
            .process_group(0)
            .spawn()
            .unwrap();
        let pid = child.id();
        let runs = TerminalRuns::default();
        runs.0.lock().unwrap().insert("run-1".to_string(), pid);

        cancel_terminal_run(&runs, "run-1");
        // Removal is the wait-thread's job once the process actually exits (simulated here by
        // start_workspace_command), not cancel_terminal_run's — so app-exit cleanup can still
        // reach this pid while termination is still in flight on its background thread.
        assert_eq!(runs.0.lock().unwrap().get("run-1").copied(), Some(pid));

        let mut exited = false;
        for _ in 0..50 {
            if let Ok(Some(_)) = child.try_wait() {
                exited = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert!(exited, "process should have been killed");
    }

    /// Spawns a TERM-ignoring python3 process as the CHILD of a plain shell (both in the shell's
    /// own new process group) and waits for a "ready" handshake carrying python3's own pid, so
    /// the handler is installed before the caller sends any signal. Also spawns a thread that
    /// reaps the shell the moment it exits (it dies from TERM almost immediately, well before its
    /// ignoring child does) — without that, the shell lingers as a zombie, whose pid still
    /// answers a liveness check regardless of whether that check targets a single pid or the whole
    /// group, masking the very difference this test exists to catch. Returns (the group's pid,
    /// i.e. the shell's own pid; python3's own pid).
    #[cfg(not(target_os = "windows"))]
    fn spawn_term_ignoring_child_under_a_shell() -> (u32, u32) {
        use std::io::{BufRead, BufReader};
        use std::os::unix::process::CommandExt;
        use std::process::Stdio;
        // Matches start_workspace_command's own shell invocation exactly (`/bin/zsh -lc`, a login
        // shell) — a plain non-login `sh -c` does not reproduce this: it does not actually die
        // from TERM while waiting on this foreground child, so the scenario never arises.
        // The trailing `; true` is load-bearing: zsh exec-replaces itself (same pid) for a single
        // simple command, so python3 and the "shell" would literally be one process with no
        // separate orphan to leak. A statement after the command forces zsh to fork instead.
        let script = "import os, signal, sys, time; signal.signal(signal.SIGTERM, signal.SIG_IGN); print(os.getpid()); sys.stdout.flush(); time.sleep(30)";
        let mut shell = std::process::Command::new("/bin/zsh")
            .args(["-lc", &format!("python3 -c \"{script}\"; true")])
            .process_group(0)
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let pid = shell.id();
        let mut line = String::new();
        BufReader::new(shell.stdout.take().unwrap()).read_line(&mut line).unwrap();
        let child_pid: u32 = line.trim().parse().unwrap();
        std::thread::spawn(move || {
            let _ = shell.wait();
        });
        (pid, child_pid)
    }

    /// Independent of `terminal_process_alive` (the function under test): asks the OS directly
    /// whether this exact pid still exists, so the test's oracle can't be fooled by the very bug
    /// (checking only the group leader, not the orphaned child) it exists to catch.
    #[cfg(not(target_os = "windows"))]
    fn pid_exists(pid: u32) -> bool {
        std::process::Command::new("/bin/kill")
            .args(["-0", &pid.to_string()])
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
    }

    #[test]
    #[cfg(not(target_os = "windows"))]
    fn kill_terminal_process_still_kills_a_term_ignoring_child_after_its_own_shell_has_already_exited() {
        let (pid, child_pid) = spawn_term_ignoring_child_under_a_shell();

        kill_terminal_process(pid);

        let mut child_gone = false;
        for _ in 0..50 {
            if !pid_exists(child_pid) {
                child_gone = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert!(child_gone, "the orphaned TERM-ignoring child should have been killed too");
    }

    #[test]
    #[cfg(not(target_os = "windows"))]
    fn kill_all_terminal_runs_still_kills_a_term_ignoring_child_after_its_own_shell_has_already_exited() {
        let (pid, child_pid) = spawn_term_ignoring_child_under_a_shell();
        let runs = TerminalRuns::default();
        runs.0.lock().unwrap().insert("run-1".to_string(), pid);

        kill_all_terminal_runs(&runs);

        let mut child_gone = false;
        for _ in 0..50 {
            if !pid_exists(child_pid) {
                child_gone = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert!(child_gone, "the orphaned TERM-ignoring child should have been killed too");
        assert!(runs.0.lock().unwrap().is_empty());
    }

    #[test]
    fn extracts_only_selected_hunk() {
        let patch = "header\n@@ -1 +1 @@\n-a\n+b\n@@ -9 +9 @@\n-x\n+y\n";
        assert_eq!(single_hunk(patch, 1).unwrap(), "header\n@@ -9 +9 @@\n-x\n+y\n");
        assert!(single_hunk(patch, 2).is_err());
    }
}
