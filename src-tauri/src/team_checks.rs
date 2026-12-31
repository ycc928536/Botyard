use super::{
    agent_cli::{executable, search_dirs, terminate},
    checkpoint::team_snapshot,
    ensure_isolated_task_worktree, task_worktrees_root,
};
use std::{
    collections::HashMap,
    io::Read,
    path::Path,
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, LazyLock, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

type Step = &'static [&'static str];
static CHECKS: LazyLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = LazyLock::new(Default::default);

#[derive(serde::Serialize)]
pub struct Evidence {
    command: String,
    ok: bool,
    output: String,
}

fn commands(root: &Path) -> Result<Vec<Step>, String> {
    let has = |name: &str| root.join(name).is_file();
    let mut steps: Vec<Step> = vec![];
    if has("pom.xml") {
        steps.push(&["mvn", "-B", "test"]);
    }
    if has("build.gradle") || has("build.gradle.kts") {
        steps.push(&["gradle", "--no-daemon", "test"]);
    }
    if has("Cargo.toml") {
        steps.push(&["cargo", "test", "--workspace"]);
    }
    if has("go.mod") {
        steps.push(&["go", "test", "./..."]);
    }
    if has("pytest.ini") || has("pyproject.toml") || has("setup.py") {
        steps.push(&["python3", "-m", "pytest", "-q"]);
    }
    if has("package.json") {
        let manifest: serde_json::Value = serde_json::from_slice(
            &std::fs::read(root.join("package.json")).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        let scripts = &manifest["scripts"];
        if scripts["test"].is_string() {
            let (install, build, test): (Step, Step, Step) = if has("pnpm-lock.yaml") {
                (
                    &["pnpm", "install", "--frozen-lockfile"],
                    &["pnpm", "run", "build"],
                    &["pnpm", "test"],
                )
            } else if has("yarn.lock") {
                (
                    &["yarn", "install", "--frozen-lockfile"],
                    &["yarn", "run", "build"],
                    &["yarn", "test"],
                )
            } else if has("package-lock.json") {
                (&["npm", "ci"], &["npm", "run", "build"], &["npm", "test"])
            } else {
                return Err("Node 项目缺少支持的依赖锁文件，未执行验收。".into());
            };
            steps.push(install);
            if scripts["build"].is_string() {
                steps.push(build);
            }
            steps.push(test);
        }
    }
    if steps.is_empty() {
        return Err("未识别支持的项目测试入口，无法自动验收。".into());
    }
    Ok(steps)
}

fn tail(mut pipe: impl Read) -> Vec<u8> {
    let mut buf = [0; 4096];
    let mut data = Vec::new();
    while let Ok(n) = pipe.read(&mut buf) {
        if n == 0 {
            break;
        }
        data.extend_from_slice(&buf[..n]);
        if data.len() > 8192 {
            data.drain(..data.len() - 8192);
        }
    }
    data
}

fn execute(root: &Path, step: Step, stop: &AtomicBool) -> Result<Evidence, String> {
    let mut dirs = search_dirs();
    if let Some(home) = std::env::var_os("HOME") {
        dirs.push(Path::new(&home).join(".cargo/bin"));
    }
    let exe = executable(&dirs, step[0])
        .ok_or_else(|| format!("找不到 {}，请检查开发环境。", step[0]))?;
    let mut cmd = Command::new(exe);
    cmd.current_dir(root)
        .args(&step[1..])
        .env("CI", "true")
        .env(
            "PATH",
            std::env::join_paths(dirs).map_err(|e| e.to_string())?,
        )
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let out = child.stdout.take().unwrap();
    let err = child.stderr.take().unwrap();
    let stdout = thread::spawn(move || tail(out));
    let stderr = thread::spawn(move || tail(err));
    let start = Instant::now();
    loop {
        if stop.load(Ordering::Acquire) || start.elapsed() >= Duration::from_secs(600) {
            terminate(&mut child);
            return Err("验收取消或单步超时（10 分钟），未合并。".into());
        }
        if stdout.is_finished() && stderr.is_finished() {
            match child.try_wait() {
                Ok(Some(status)) => {
                    let bytes = [
                        stdout.join().unwrap_or_default(),
                        vec![b'\n'],
                        stderr.join().unwrap_or_default(),
                    ]
                    .concat();
                    return Ok(Evidence {
                        command: step.join(" "),
                        ok: status.success(),
                        output: String::from_utf8_lossy(&bytes).into_owned(),
                    });
                }
                Err(e) => {
                    terminate(&mut child);
                    return Err(e.to_string());
                }
                Ok(None) => {}
            }
        }
        thread::sleep(Duration::from_millis(80));
    }
}

#[tauri::command]
pub fn cancel_team_check(id: String) {
    if let Some(flag) = CHECKS.lock().unwrap_or_else(|e| e.into_inner()).get(&id) {
        flag.store(true, Ordering::Release);
    }
}

#[tauri::command]
pub async fn team_check(
    app: tauri::AppHandle,
    cwd: String,
    id: String,
    expected: String,
) -> Result<Vec<Evidence>, String> {
    let stop = Arc::new(AtomicBool::new(false));
    {
        let mut active = CHECKS.lock().unwrap_or_else(|e| e.into_inner());
        if active.contains_key(&id) {
            return Err("重复验收请求".into());
        }
        active.insert(id.clone(), stop.clone());
    }
    let result = tauri::async_runtime::spawn_blocking(move || {
        let tasks = task_worktrees_root(&app)?;
        ensure_isolated_task_worktree(&tasks, &cwd)?;
        let root = Path::new(&cwd);
        if team_snapshot(&tasks, &cwd)? != expected {
            return Err("验收工作树与待交付内容不一致".to_string());
        }
        let steps = commands(root)?;
        let list = steps.iter().map(|s| s.join(" ")).collect::<Vec<_>>().join("\n");
        let warning = "将在独立工作树执行以下命令。项目脚本具有本机权限，可能联网，失败日志摘要将提供给修复成员。仅在信任项目时继续。";
        if stop.load(Ordering::Acquire) || !app.dialog().message(format!("{warning}\n{cwd}\n\n{list}"))
            .title("确认编译与测试").buttons(MessageDialogButtons::OkCancel).blocking_show() {
            return Err("已拒绝运行验收，未合并。".into());
        }
        if team_snapshot(&tasks, &cwd)? != expected {
            return Err("确认期间验收内容已变化".into());
        }
        let mut evidence = vec![];
        for step in steps {
            if stop.load(Ordering::Acquire) { return Err("已取消验收".into()); }
            let check = execute(root,step,&stop)?;
            let ok = check.ok;
            evidence.push(check);
            if !ok { break; }
        }
        Ok(evidence)
    }).await;
    CHECKS.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
    result.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn team_diff(
    app: tauri::AppHandle,
    cwd: String,
    base: String,
    expected: String,
) -> Result<String, String> {
    let tasks = task_worktrees_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        ensure_isolated_task_worktree(&tasks, &cwd)?;
        if team_snapshot(&tasks, &cwd)? != expected
            || super::run_git(Path::new(&cwd), &["rev-parse", "HEAD^{tree}"])?.trim() != base
        {
            return Err("待审查快照已改变，未交付。".into());
        }
        let diff = super::run_git(
            Path::new(&cwd),
            &[
                "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--no-color",
            "--unified=6",
            &base,
            &expected,
            "--",
        ],
    )?;
    if diff.len() > 96000
        || diff
            .lines()
            .any(|l| l.starts_with("Binary files ") || l.starts_with("GIT binary patch"))
    {
        return Err("修改包含二进制文件或 Diff 超过 96 KB，请拆分任务或人工审查。".into());
    }
    Ok(diff)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn detects_and_runs_real_tests() {
        let root = std::env::temp_dir().join(format!("am-check-{}", std::process::id()));
        std::fs::create_dir(&root).unwrap();
        assert!(commands(&root).is_err());
        std::fs::write(
            root.join("package.json"),
            r#"{"scripts":{"test":"node --test"}}"#,
        )
        .unwrap();
        std::fs::write(root.join("package-lock.json"), "{}").unwrap();
        assert_eq!(commands(&root).unwrap()[1], ["npm", "test"]);
        std::fs::write(root.join("test_local.py"),"import unittest\nclass Test(unittest.TestCase):\n def test_local(self): self.assertTrue(True)\n").unwrap();
        let stop = AtomicBool::new(false);
        let test: Step = &["python3", "-m", "unittest", "discover"];
        assert!(execute(&root, test, &stop).unwrap().ok);
        std::fs::write(
            root.join("test_local.py"),
            "raise Exception('failed check')",
        )
        .unwrap();
        let failure = execute(&root, test, &stop).unwrap();
        assert!(!failure.ok && failure.output.contains("failed check"));
        std::fs::remove_dir_all(root).unwrap();
    }
}
