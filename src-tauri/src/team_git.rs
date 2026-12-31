use super::{ensure_isolated_task_worktree, git_repository_root, run_git, task_worktrees_root};
use std::{
    collections::HashSet,
    io::Write,
    path::Path,
    process::{Command, Stdio},
};

fn git(root: &Path, args: &[&str]) -> Result<String, String> {
    Ok(run_git(root, args)?.trim_end().to_owned())
}

fn tree(root: &Path) -> Result<String, String> {
    git(root, &["rev-parse", "HEAD^{tree}"])
}

fn check_id(value: &str) -> Result<(), String> {
    if !matches!(value.len(), 40 | 64) || !value.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("无效的 Git 树标识".into());
    }
    Ok(())
}

fn clean(root: &Path) -> Result<(), String> {
    if !git(root, &["status", "--porcelain", "--untracked-files=normal"])?.is_empty() {
        return Err("隔离协作需要干净的 Git 工作区，请先处理现有修改。".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn team_base(cwd: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = git_repository_root(&cwd)?;
        if root != Path::new(&cwd).canonicalize().map_err(|e| e.to_string())? {
            return Err("请关联 Git 仓库根目录后再开启隔离协作。".into());
        }
        clean(&root)?;
        tree(&root)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn patch(root: &Path, base: &str, trees: &[String]) -> Result<(Vec<String>, Vec<u8>), String> {
    check_id(base)?;
    let mut seen = HashSet::new();
    let mut paths = Vec::new();
    let mut bytes = Vec::new();
    for after in trees {
        check_id(after)?;
        let names = git(
            root,
            &[
                "diff",
                "--no-renames",
                "--name-only",
                "-z",
                base,
                after,
                "--",
            ],
        )?;
        for file in names.split_terminator('\0') {
            if !seen.insert(file.to_owned()) {
                return Err(format!("并行修改冲突：{file}。工作树已保留，未合并。"));
            }
            paths.push(file.to_owned());
        }
        let out = Command::new("git")
            .current_dir(root)
            .args([
                "diff",
                "--no-ext-diff",
                "--no-textconv",
                "--binary",
                "--no-renames",
                base,
                after,
                "--",
            ])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).into_owned());
        }
        bytes.extend(out.stdout);
    }
    Ok((paths, bytes))
}

fn apply(root: &Path, bytes: &[u8], check: bool) -> Result<(), String> {
    if bytes.is_empty() {
        return Ok(());
    }
    let mut cmd = Command::new("git");
    cmd.current_dir(root).args(["apply", "--whitespace=nowarn"]);
    if check {
        cmd.arg("--check");
    }
    let mut child = cmd
        .arg("-")
        .stdin(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut stdin = child.stdin.take().ok_or_else(|| "无法打开 git stdin".to_string())?;
    let owned_bytes = bytes.to_vec();
    let writer = std::thread::spawn(move || stdin.write_all(&owned_bytes));
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    let sent = writer.join().map_err(|_| "写入补丁线程失败".to_string())?;
    if !out.status.success() {
        return Err(format!(
            "补丁无法安全合并：{}",
            String::from_utf8_lossy(&out.stderr)
        ));
    }
    sent.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn team_patch(
    app: tauri::AppHandle,
    cwd: String,
    base: String,
    trees: Vec<String>,
    publish: bool,
    preview: bool,
) -> Result<Vec<String>, String> {
    let tasks = if publish { None } else { Some(task_worktrees_root(&app)?) };
    tauri::async_runtime::spawn_blocking(move || {
        let root = git_repository_root(&cwd)?;
        if root != Path::new(&cwd).canonicalize().map_err(|e| e.to_string())? {
            return Err("合并目标必须是仓库根目录".into());
        }
        if publish {
            clean(&root)?;
            if tree(&root)? != base {
                return Err("项目基线已改变，取消合并".into());
            }
        } else {
            let tasks = tasks.ok_or_else(|| "工作区路径不可用".to_string())?;
            ensure_isolated_task_worktree(&tasks, &cwd)?;
            if super::checkpoint::team_snapshot(&tasks, &cwd)? != base {
                return Err("临时工作区已变化，取消合并".into());
            }
        }
        let (paths, bytes) = patch(&root, &base, &trees)?;
        apply(&root, &bytes, true)?;
        if !preview {
            apply(&root, &bytes, false)?;
        }
        Ok(paths)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn team_snapshot(app: tauri::AppHandle, cwd: String) -> Result<String, String> {
    let tasks = task_worktrees_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || super::checkpoint::team_snapshot(&tasks, &cwd))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        time::{SystemTime, UNIX_EPOCH},
    };
    #[test]
    fn merge_keeps_index_and_blocks_overlapping_paths() {
        let temp = std::env::temp_dir().join(format!(
            "am-wave-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let main = temp.join("main");
        fs::create_dir_all(&main).unwrap();
        git(&main, &["init"]).unwrap();
        fs::write(main.join("a"), "original\n").unwrap();
        git(&main, &["add", "a"]).unwrap();
        git(
            &main,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.org",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "-m",
                "init",
            ],
        )
        .unwrap();
        let head = tree(&main).unwrap();
        let tasks = temp.join("tasks");
        let mut trees = Vec::new();
        for (i, file) in ["a", "b", "a"].iter().enumerate() {
            let path = tasks.join("repo").join(i.to_string());
            git(
                &main,
                &["worktree", "add", "--detach", path.to_str().unwrap()],
            )
            .unwrap();
            fs::write(path.join(file), format!("{i}\n")).unwrap();
            trees.push(crate::checkpoint::team_snapshot(&tasks, path.to_str().unwrap()).unwrap());
        }
        assert!(patch(&main, &head, &trees).unwrap_err().contains("冲突"));
        let (files, bytes) = patch(&main, &head, &trees[..2]).unwrap();
        assert_eq!(files, ["a", "b"]);
        apply(&main, &bytes, true).unwrap();
        clean(&main).unwrap();
        apply(&main, &bytes, false).unwrap();
        assert_eq!(fs::read_to_string(main.join("a")).unwrap(), "0\n");
        assert_eq!(fs::read_to_string(main.join("b")).unwrap(), "1\n");
        assert_eq!(git(&main, &["write-tree"]).unwrap(), head);
        assert!(clean(&main).is_err());
        fs::remove_dir_all(temp).unwrap();
    }
}
