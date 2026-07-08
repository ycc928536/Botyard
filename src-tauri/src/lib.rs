mod settings_store;

use settings_store::{
    load_run_settings_from_path, load_workspace_state_from_path, save_run_settings_to_path,
    save_workspace_state_to_path, RunSettings,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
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

fn settings_db_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let app_data_dir = app.path().app_data_dir().map_err(|error| error.to_string())?;
    std::fs::create_dir_all(&app_data_dir).map_err(|error| error.to_string())?;
    Ok(app_data_dir.join("settings.db"))
}

#[tauri::command]
fn load_run_settings(app: tauri::AppHandle) -> Result<Option<RunSettings>, String> {
    load_run_settings_from_path(settings_db_path(&app)?).map_err(|error| error.to_string())
}

#[tauri::command]
fn save_run_settings(app: tauri::AppHandle, settings: RunSettings) -> Result<(), String> {
    save_run_settings_to_path(settings_db_path(&app)?, settings).map_err(|error| error.to_string())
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
fn load_git_diff_summary(cwd: String) -> Result<Vec<ChangedFile>, String> {
    let unstaged = parse_git_numstat_with_status(
        &run_git(&cwd, &["diff", "--numstat"])?,
        ChangedFileStatus::Unstaged,
    );
    let staged = parse_git_numstat_with_status(
        &run_git(&cwd, &["diff", "--cached", "--numstat"])?,
        ChangedFileStatus::Staged,
    );
    let untracked = parse_git_untracked_files(&run_git(
        &cwd,
        &["ls-files", "--others", "--exclude-standard"],
    )?);

    Ok(merge_git_diff_summaries(unstaged, staged, untracked))
}

#[tauri::command]
fn load_git_file_patch(
    cwd: String,
    path: String,
    status: ChangedFileStatus,
) -> Result<GitFilePatch, String> {
    build_git_file_patch_sections(&path, status, |args| run_git(&cwd, args))
        .map(|sections| GitFilePatch { sections })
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
    let full_path = std::path::Path::new(&cwd).join(&path);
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
    let full_path = std::path::Path::new(&cwd).join(&path);
    std::fs::read_to_string(&full_path)
        .map_err(|error| format!("Failed to read {}: {}", full_path.display(), error))
}

#[tauri::command]
fn write_file(cwd: String, path: String, content: String) -> Result<(), String> {
    let full_path = std::path::Path::new(&cwd).join(&path);
    if let Some(parent) = full_path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    std::fs::write(&full_path, &content)
        .map_err(|error| format!("Failed to write {}: {}", full_path.display(), error))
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

fn run_git(cwd: &str, args: &[&str]) -> Result<String, String> {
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

fn git_file_patch_args(path: &str, status: ChangedFileStatus) -> Vec<&str> {
    if status == ChangedFileStatus::Staged {
        vec!["diff", "--cached", "--", path]
    } else {
        vec!["diff", "--", path]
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
        .invoke_handler(tauri::generate_handler![
            load_run_settings,
            save_run_settings,
            load_workspace_state,
            save_workspace_state,
            load_git_diff_summary,
            load_git_file_patch,
            list_directory,
            read_file,
            write_file
        ])
        .run(tauri::generate_context!())
        .expect("failed to run tauri app");
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
