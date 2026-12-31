use std::{
    collections::HashMap,
    env,
    io::{BufRead, BufReader, Read, Write},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

#[derive(Default)]
pub struct Runs(Mutex<HashMap<String, Arc<AtomicBool>>>);

pub(super) fn search_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<_> = env::split_paths(&env::var_os("PATH").unwrap_or_default())
        .filter(|path| path.is_absolute())
        .collect();
    dirs.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].map(PathBuf::from));
    if let Some(home) = env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
    {
        dirs.extend(
            [".local/bin", ".npm-global/bin", ".volta/bin", ".bun/bin"].map(|p| home.join(p)),
        );
        if let Ok(nodes) = home.join(".nvm/versions/node").read_dir() {
            dirs.extend(nodes.flatten().map(|node| node.path().join("bin")));
        }
    }
    dirs.push("/Applications/Codex.app/Contents/Resources".into());
    dirs
}

/// PATH for the sidecar, so skills find the same tools the app itself looks for.
pub fn tool_search_path_sync() -> Result<String, String> {
    let mut seen = std::collections::HashSet::new();
    let dirs = search_dirs()
        .into_iter()
        .filter(|dir| seen.insert(dir.clone()));
    env::join_paths(dirs)
        .map_err(|error| error.to_string())?
        .into_string()
        .map_err(|_| "PATH 不是有效的 UTF-8".into())
}

#[tauri::command]
pub async fn tool_search_path() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(tool_search_path_sync)
        .await
        .map_err(|e| e.to_string())?
}

pub(super) fn executable(dirs: &[PathBuf], name: &str) -> Option<PathBuf> {
    let binary = format!("{}{}", name, env::consts::EXE_SUFFIX);
    dirs.iter().map(|dir| dir.join(&binary)).find(|path| {
        let Ok(metadata) = path.metadata() else {
            return false;
        };
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if metadata.permissions().mode() & 0o111 == 0 {
                return false;
            }
        }
        metadata.is_file()
    })
}

#[tauri::command]
pub async fn detect_agent_clis() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(|| {
        let dirs = search_dirs();
        ["claude", "codex", "gemini", "agy"]
            .into_iter()
            .filter(|name| executable(&dirs, name).is_some())
            .map(String::from)
            .collect()
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub fn cancel_codex_run(run_id: String, runs: tauri::State<'_, Runs>) -> bool {
    let active = runs.0.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(cancelled) = active.get(&run_id) {
        cancelled.store(true, Ordering::Release);
        return true;
    }
    false
}

/// No `--ephemeral`: the saved session is what `resume` reads on the next message.
const CODEX_EXEC_ARGS: [&str; 9] = [
    "--ask-for-approval",
    "never",
    "exec",
    "--json",
    "--ignore-user-config",
    "--disable",
    "hooks",
    "--disable",
    "plugins",
];

/// Streams one Codex turn as JSONL. Each line is forwarded to the window as a
/// `codex://event/<run_id>` event; the final message is returned for the caller.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn run_codex_stream(
    app: tauri::AppHandle,
    run_id: String,
    cwd: String,
    prompt: String,
    model: Option<String>,
    effort: Option<String>,
    sandbox: Option<String>,
    resume_session_id: Option<String>,
    worktree: Option<bool>,
    additional_directories: Option<Vec<String>>,
    timeout_secs: Option<u64>,
    runs: tauri::State<'_, Runs>,
) -> Result<(), String> {
    let cwd = PathBuf::from(cwd);
    if !cwd.is_absolute() || !cwd.is_dir() {
        return Err("请选择有效的绝对工作目录。".into());
    }
    if run_id.trim().is_empty() || prompt.trim().is_empty() {
        return Err("任务 ID 和提示词不能为空。".into());
    }
    let sandbox = match sandbox.as_deref() {
        None | Some("read-only") => "read-only",
        Some("workspace-write") => "workspace-write",
        other => return Err(format!("不支持的沙箱模式：{}", other.unwrap_or(""))),
    };
    if let Some(id) = resume_session_id.as_deref() {
        // Session ids come back from Codex itself; reject anything that is not a plain id.
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return Err("会话 ID 无效".into());
        }
    }
    let cancelled = Arc::new(AtomicBool::new(false));
    {
        let mut active = runs.0.lock().unwrap_or_else(|e| e.into_inner());
        if active.contains_key(&run_id) {
            return Err("该 Codex 任务已在执行。".into());
        }
        active.insert(run_id.clone(), cancelled.clone());
    }
    let channel = format!("codex://event/{run_id}");
    let result = tauri::async_runtime::spawn_blocking(move || {
        let dirs = search_dirs();
        let binary = executable(&dirs, "codex").ok_or("未找到 Codex CLI。")?;
        let mut cmd = Command::new(binary);
        cmd.env("PATH", env::join_paths(dirs).map_err(|e| e.to_string())?)
            .current_dir(&cwd)
            .args(CODEX_EXEC_ARGS)
            .args(["--sandbox", sandbox, "--skip-git-repo-check", "--color", "never"]);
        if let Some(name) = model {
            if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || "._-/".contains(c)) {
                return Err("模型名称无效".into());
            }
            cmd.arg(format!("--model={name}"));
        }
        add_reasoning_effort(&mut cmd, effort.as_deref())?;
        if worktree.unwrap_or(false) {
            cmd.arg("--worktree");
        }
        for dir in additional_directories.unwrap_or_default() {
            let path = PathBuf::from(&dir);
            if !path.is_absolute() || !path.is_dir() {
                return Err(format!("附加目录无效：{dir}"));
            }
            cmd.arg("--add-dir").arg(path);
        }
        if let Some(id) = resume_session_id {
            cmd.arg("resume").arg(id);
        }
        cmd.arg("-");
        let timeout = Duration::from_secs(timeout_secs.unwrap_or(1800).clamp(30, 7200));
        let emit = move |line: String| {
            use tauri::Emitter;
            let _ = app.emit(&channel, line);
        };
        stream(emit, cmd, prompt, &cancelled, timeout)
    })
    .await;
    runs.0.lock().unwrap_or_else(|e| e.into_inner()).remove(&run_id);
    result.map_err(|e| e.to_string())?
}

/// Runs the command, forwarding each stdout line to `channel`. stderr is captured
/// and reported with the failure, so real causes (auth, quota) reach the user.
fn stream<S: Fn(String) + Send + 'static>(
    sink: S,
    mut cmd: Command,
    prompt: String,
    cancelled: &AtomicBool,
    timeout: Duration,
) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Codex CLI 启动失败：{e}"))?;
    let mut stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let input = thread::spawn(move || stdin.write_all(prompt.as_bytes()));
    let errors = thread::spawn(move || {
        // Always drain stderr to EOF so a verbose child never blocks on a full OS pipe buffer.
        let mut kept = Vec::new();
        let mut buf = [0u8; 4096];
        let mut reader = stderr;
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let remaining = (64 * 1024usize).saturating_sub(kept.len());
                    if remaining > 0 {
                        kept.extend_from_slice(&buf[..n.min(remaining)]);
                    }
                }
            }
        }
        String::from_utf8_lossy(&kept).into_owned()
    });
    let lines = thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            if line.trim().is_empty() {
                continue;
            }
            sink(line);
        }
    });
    let start = Instant::now();
    loop {
        if cancelled.load(Ordering::Acquire) {
            terminate(&mut child);
            return Err("Codex 任务已取消。".into());
        }
        if start.elapsed() >= timeout {
            terminate(&mut child);
            return Err("Codex 任务超时。".into());
        }
        if !input.is_finished() || !lines.is_finished() {
            thread::sleep(Duration::from_millis(50));
            continue;
        }
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(status)) => {
                let detail = errors.join().unwrap_or_default();
                let detail = detail.trim();
                return Err(if detail.is_empty() {
                    format!("Codex 执行失败（{status}），请检查 CLI 版本及登录状态。")
                } else {
                    format!("Codex 执行失败（{status}）：{detail}")
                });
            }
            Ok(None) => thread::sleep(Duration::from_millis(50)),
            Err(e) => {
                terminate(&mut child);
                return Err(e.to_string());
            }
        }
    }
    let _ = input.join();
    let _ = lines.join();
    Ok(())
}

pub(super) fn terminate(child: &mut Child) {
    #[cfg(unix)]
    {
        // Each run has its own process group, including npm launchers and their native children.
        unsafe extern "C" {
            fn kill(pid: i32, signal: i32) -> i32;
        }
        // SAFETY: child was started in a new group and has not been reaped yet.
        unsafe {
            kill(-(child.id() as i32), 9);
        }
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn add_reasoning_effort(cmd: &mut Command, effort: Option<&str>) -> Result<(), String> {
    let Some(level) = effort else { return Ok(()) };
    if !matches!(level, "low" | "medium" | "high" | "xhigh") {
        return Err("推理强度无效".into());
    }
    // codex exec accepts the per-run config override, not --reasoning-effort.
    cmd.arg("-c").arg(format!(r#"model_reasoning_effort="{level}""#));
    Ok(())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn codex_keeps_its_session_so_the_next_message_can_resume_it() {
        assert!(!CODEX_EXEC_ARGS.contains(&"--ephemeral"));
    }

    #[test]
    fn tool_search_path_has_homebrew_and_no_duplicates() {
        let joined = tool_search_path_sync().unwrap();
        let dirs: Vec<_> = env::split_paths(&joined).collect();
        assert!(dirs.contains(&PathBuf::from("/opt/homebrew/bin")));
        let unique: std::collections::HashSet<_> = dirs.iter().collect();
        assert_eq!(unique.len(), dirs.len());
    }

    use std::sync::Mutex as StdMutex;

    #[test]
    fn reasoning_effort_uses_exec_config_override() {
        let mut cmd = Command::new("codex");
        add_reasoning_effort(&mut cmd, None).unwrap();
        assert!(add_reasoning_effort(&mut cmd, Some("invalid")).is_err());
        assert_eq!(cmd.get_args().count(), 0);
        for level in ["low", "medium", "high", "xhigh"] {
            let mut cmd = Command::new("codex");
            add_reasoning_effort(&mut cmd, Some(level)).unwrap();
            let args: Vec<_> = cmd.get_args().map(|s| s.to_str().unwrap()).collect();
            assert_eq!(args, ["-c", &format!("model_reasoning_effort=\"{level}\"")]);
        }
    }

    #[test]
    fn forwards_literal_stdin_and_streams_each_line() {
        let prompt = "测试 $HOME && --help\n第二行";
        let seen = Arc::new(StdMutex::new(Vec::new()));
        let sink = {
            let seen = seen.clone();
            move |line: String| seen.lock().unwrap().push(line)
        };
        stream(
            sink,
            Command::new("/bin/cat"),
            prompt.into(),
            &AtomicBool::new(false),
            Duration::from_secs(5),
        )
        .unwrap();
        assert_eq!(
            *seen.lock().unwrap(),
            vec!["测试 $HOME && --help".to_string(), "第二行".to_string()]
        );
    }

    #[test]
    fn cancels_and_times_out() {
        for (cancel, expected) in [(true, "已取消"), (false, "超时")] {
            let mut cmd = Command::new("/bin/sleep");
            cmd.arg("10");
            assert!(stream(
                |_| {},
                cmd,
                "test".into(),
                &AtomicBool::new(cancel),
                Duration::from_millis(10)
            )
            .unwrap_err()
            .contains(expected));
        }
    }

    #[test]
    fn reports_stderr_with_the_failure() {
        let mut cmd = Command::new("/bin/sh");
        cmd.arg("-c").arg("echo 'quota exceeded' >&2; exit 1");
        let error = stream(
            |_| {},
            cmd,
            "test".into(),
            &AtomicBool::new(false),
            Duration::from_secs(5),
        )
        .unwrap_err();
        assert!(error.contains("quota exceeded"), "{error}");
    }
}
