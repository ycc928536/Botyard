use super::{ensure_isolated_task_worktree, git_repository_root, run_git, task_worktrees_root};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

static LOCK: Mutex<()> = Mutex::new(());
type Result<T> = std::result::Result<T, String>;

#[derive(Serialize, Deserialize, PartialEq, Debug)]
struct Snapshot {
    head: String,
    branch: String,
    index: String,
    files: String,
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

struct Workspace {
    root: PathBuf,
    store: PathBuf,
}

impl Workspace {
    fn open(tasks: &Path, cwd: &str) -> Result<Self> {
        ensure_isolated_task_worktree(tasks, cwd)?;
        let root = git_repository_root(cwd)?;
        if root != Path::new(cwd).canonicalize().map_err(err)?
            || !root.join(".git").is_file()
            || root
                .strip_prefix(tasks.canonicalize().map_err(err)?)
                .map_err(err)?
                .components()
                .count()
                != 2
        {
            return Err("仅支持独立任务工作树根目录".into());
        }
        let store = tasks.with_file_name("turn-checkpoints");
        fs::create_dir_all(&store).map_err(err)?;
        Ok(Self { root, store })
    }

    fn git(&self, args: &[&str]) -> Result<String> {
        Ok(run_git(&self.root, args)?.trim_end().to_owned())
    }

    // Capture unstaged and untracked changes without staging them in the user's index.
    fn snapshot(&self, dir: &Path) -> Result<Snapshot> {
        let head = self.git(&["rev-parse", "HEAD"])?;
        let branch = self.git(&["rev-parse", "--abbrev-ref", "HEAD"])?;
        let index = self.git(&["write-tree"])?;
        let tmp = dir.join("scratch-index");
        let isolated = |args: &[&str]| {
            let out = Command::new("git")
                .current_dir(&self.root)
                .env("GIT_INDEX_FILE", &tmp)
                .args(args)
                .output()
                .map_err(err)?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).into_owned());
            }
            Ok(String::from_utf8_lossy(&out.stdout).trim().to_owned())
        };
        isolated(&["read-tree", &index])?;
        isolated(&["add", "-A", "--", "."])?;
        let files = isolated(&["write-tree"])?;
        fs::remove_file(tmp).map_err(err)?;
        Ok(Snapshot {
            head,
            branch,
            index,
            files,
        })
    }

    fn begin(&self) -> Result<String> {
        let id = format!(
            "{:032x}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(err)?
                .as_nanos()
        );
        let dir = self.store.join(&id);
        fs::create_dir(&dir).map_err(err)?;
        let before = self.snapshot(&dir)?;
        fs::write(
            dir.join("before"),
            serde_json::to_vec(&(&self.root, before)).map_err(err)?,
        )
        .map_err(err)?;
        Ok(id)
    }

    fn load(&self, id: &str) -> Result<(PathBuf, Snapshot)> {
        if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("无效的检查点".into());
        }
        let dir = self.store.join(id);
        let (root, before): (PathBuf, Snapshot) =
            serde_json::from_slice(&fs::read(dir.join("before")).map_err(err)?).map_err(err)?;
        if root != self.root {
            return Err("检查点与任务目录不匹配".into());
        }
        Ok((dir, before))
    }

    fn finish(&self, id: &str) -> Result<()> {
        let (dir, before) = self.load(id)?;
        if dir.join("after").exists() || dir.join("restored").exists() {
            return Err("该检查点已结束".into());
        }
        let after = self.snapshot(&dir)?;
        if before.head != after.head || before.branch != after.branch {
            return Err("分支或提交已变化，无法回退".into());
        }
        fs::write(
            dir.join("pending"),
            serde_json::to_vec(&after).map_err(err)?,
        )
        .map_err(err)?;
        fs::rename(dir.join("pending"), dir.join("after")).map_err(err)
    }

    fn restore(&self, id: &str) -> Result<()> {
        let (dir, before) = self.load(id)?;
        let after: Snapshot =
            serde_json::from_slice(&fs::read(dir.join("after")).map_err(err)?).map_err(err)?;
        if self.snapshot(&dir)? != after {
            return Err("检查点之后存在其他改动，已取消回退".into());
        }
        if after.index != before.index {
            self.git(&["read-tree", "--dry-run", &before.index])?;
        }
        // Git checks paths, symlink traversal and existing untracked destinations before applying.
        if after.files != before.files {
            let patch = dir.join("rollback.patch");
            let out = Command::new("git")
                .current_dir(&self.root)
                .args([
                    "diff",
                    "--binary",
                    "--no-color",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--no-renames",
                    "--src-prefix=a/",
                    "--dst-prefix=b/",
                    &after.files,
                    &before.files,
                    "--",
                ])
                .stdout(fs::File::create(&patch).map_err(err)?)
                .output()
                .map_err(err)?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).into_owned());
            }
            self.git(&[
                "apply",
                "--whitespace=nowarn",
                patch.to_str().ok_or("无效路径")?,
            ])?;
            let _ = fs::remove_file(patch);
        }
        if after.index != before.index {
            self.git(&["read-tree", &before.index])?;
        }
        if self.snapshot(&dir)? != before {
            return Err("回退后文件与检查点不一致，请检查 Git 变更".into());
        }
        fs::rename(dir.join("after"), dir.join("restored")).map_err(err)
    }
}

#[tauri::command]
pub async fn begin_checkpoint(app: tauri::AppHandle, cwd: String) -> Result<String> {
    let tasks = task_worktrees_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _lock = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        Workspace::open(&tasks, &cwd)?.begin()
    })
    .await
    .map_err(err)?
}
#[tauri::command]
pub async fn finish_checkpoint(app: tauri::AppHandle, cwd: String, id: String) -> Result<()> {
    let tasks = task_worktrees_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _lock = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        Workspace::open(&tasks, &cwd)?.finish(&id)
    })
    .await
    .map_err(err)?
}
#[tauri::command]
pub async fn restore_checkpoint(app: tauri::AppHandle, cwd: String, id: String) -> Result<()> {
    let tasks = task_worktrees_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _lock = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        Workspace::open(&tasks, &cwd)?.restore(&id)
    })
    .await
    .map_err(err)?
}

pub(super) fn team_snapshot(tasks: &Path, cwd: &str) -> Result<String> {
    let workspace = Workspace::open(tasks, cwd)?;
    let dir = workspace.store.join(format!("wave-{}", SystemTime::now().duration_since(UNIX_EPOCH).map_err(err)?.as_nanos()));
    fs::create_dir(&dir).map_err(err)?;
    let result = workspace.snapshot(&dir).map(|snapshot| snapshot.files);
    let _ = fs::remove_dir(&dir);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn checkpoint_preserves_prior_edits_and_refuses_later_edits() {
        let tmp = std::env::temp_dir().join(format!(
            "agentmatrix-turn-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let tasks = tmp.join("tasks");
        let task = tasks.join("repo/task");
        let main = tmp.join("main");
        fs::create_dir_all(&main).unwrap();
        run_git(&main, &["init"]).unwrap();
        fs::write(main.join("file"), "initial").unwrap();
        run_git(&main, &["add", "."]).unwrap();
        run_git(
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
                "initial",
            ],
        )
        .unwrap();
        run_git(
            &main,
            &["worktree", "add", "-b", "turn", task.to_str().unwrap()],
        )
        .unwrap();
        assert!(Workspace::open(&tasks, main.to_str().unwrap()).is_err());
        let w = Workspace::open(&tasks, task.to_str().unwrap()).unwrap();
        assert!(w.restore("../task").is_err());
        let file = task.join("file");
        let extra = task.join("extra");
        let new = task.join("new");
        fs::write(&file, "staged").unwrap();
        w.git(&["add", "file"]).unwrap();
        fs::write(&file, "prior").unwrap();
        fs::write(&extra, [0, 1, 2]).unwrap();
        let id = w.begin().unwrap();
        assert!(w.restore(&id).is_err());
        fs::write(&file, "agent").unwrap();
        fs::remove_file(&extra).unwrap();
        w.git(&["add", "file"]).unwrap();
        fs::write(&new, "added").unwrap();
        w.finish(&id).unwrap();
        fs::write(&file, "later").unwrap();
        assert!(w.finish(&id).is_err());
        assert!(w.restore(&id).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "later");
        fs::write(&file, "agent").unwrap();
        w.git(&["add", "new"]).unwrap();
        assert!(w.restore(&id).is_err());
        w.git(&["restore", "--staged", "new"]).unwrap();
        w.restore(&id).unwrap();
        assert_eq!(w.git(&["show", ":file"]).unwrap(), "staged");
        assert_eq!(fs::read_to_string(&file).unwrap(), "prior");
        assert_eq!(fs::read(&extra).unwrap(), [0, 1, 2]);
        assert!(!new.exists());
        assert!(w.restore(&id).is_err());
        assert_eq!(fs::read_to_string(main.join("file")).unwrap(), "initial");
        fs::remove_dir_all(tmp).unwrap();
    }
}
