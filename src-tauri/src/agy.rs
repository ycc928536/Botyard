//! Runs one shared `agy acp` process for every Antigravity conversation in the app.
//! Rust only starts the process and forwards lines; the ACP protocol itself lives in
//! `agyClient.ts` / `agyEvents.ts` so it can be unit tested without a real `agy` binary.
use crate::agent_cli::{executable, search_dirs, terminate};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    env,
    io::{BufRead, BufReader, Read, Write},
    process::{Child, ChildStderr, ChildStdin, ChildStdout, Command, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

#[derive(Default)]
pub struct Agy(Mutex<Option<Running>>);

struct Running {
    generation: u64,
    child: Child,
    // A separate lock from the one guarding `Agy`, so a write never has to hold that global
    // lock: other commands (agy_stop, the next agy_send) are never blocked behind a slow pipe.
    stdin: Arc<Mutex<ChildStdin>>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyModel {
    pub id: String,
    pub name: String,
}

/// Enough of stderr to explain a crash, without flooding the window's event log.
const STDERR_TAIL_LIMIT: usize = 64 * 1024;

fn drain_stderr(mut reader: impl Read) -> String {
    let mut tail = std::collections::VecDeque::with_capacity(STDERR_TAIL_LIMIT);
    let mut buf = [0; 8192];
    loop {
        match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                tail.drain(..(tail.len() + n).saturating_sub(STDERR_TAIL_LIMIT));
                tail.extend(&buf[..n]);
            }
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => break,
        }
    }
    String::from_utf8_lossy(tail.make_contiguous()).into_owned()
}

/// Spawns `cmd` as the new shared process, ending whatever ran before under the same lock.
/// Returns the new generation and the two pipes the caller forwards to the window.
fn spawn_running(
    state: &Mutex<Option<Running>>,
    mut cmd: Command,
) -> Result<(u64, ChildStdout, ChildStderr), String> {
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
        .map_err(|error| format!("Antigravity CLI 启动失败：{error}"))?;
    let stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();

    let mut lock = state.lock().unwrap_or_else(|e| e.into_inner());
    static NEXT_GENERATION: AtomicU64 = AtomicU64::new(1);
    let generation = NEXT_GENERATION.fetch_add(1, Ordering::Relaxed);
    if let Some(old) = lock.take() {
        let mut old_child = old.child;
        drop(old.stdin);
        terminate(&mut old_child);
    }
    *lock = Some(Running { generation, child, stdin: Arc::new(Mutex::new(stdin)) });
    Ok((generation, stdout, stderr))
}

/// Forwards each stdout line to `sink` as it arrives, then a final call with the stderr tail
/// once the process exits. stdout is always drained (and forwarded) before that final call.
fn forward<S>(generation: u64, stdout: ChildStdout, stderr: ChildStderr, sink: S)
where
    S: Fn(u64, Option<&str>, Option<&str>) + Send + 'static,
{
    thread::spawn(move || {
        let errors = thread::spawn(move || drain_stderr(stderr));
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if line.trim().is_empty() {
                continue;
            }
            sink(generation, Some(&line), None);
        }
        let detail = errors.join().unwrap_or_default();
        sink(generation, None, Some(&tail_text(&detail, 3, 300)));
    });
}

/// Last `lines` non-empty lines of `text`, joined and cut to `chars` characters.
fn tail_text(text: &str, lines: usize, chars: usize) -> String {
    let kept: Vec<&str> = text.lines().map(str::trim).filter(|line| !line.is_empty()).collect();
    let tail = kept[kept.len().saturating_sub(lines)..].join(" ");
    tail.chars().take(chars).collect()
}

fn send_line(state: &Mutex<Option<Running>>, generation: u64, line: &str) -> Result<(), String> {
    if line.contains('\n') || line.trim().is_empty() {
        return Err("只能发送单行 JSON。".to_string());
    }
    let value: Value = serde_json::from_str(line).map_err(|_| "只能发送单行 JSON。".to_string())?;
    if !value.is_object() {
        return Err("只能发送单行 JSON。".to_string());
    }
    // The global `Agy` lock is released before the write, so a slow or blocked pipe can
    // never stall another command that needs it (agy_stop, or the next agy_send).
    let stdin = {
        let lock = state.lock().unwrap_or_else(|e| e.into_inner());
        let running = lock
            .as_ref()
            .filter(|running| running.generation == generation)
            .ok_or_else(|| "Antigravity 进程已经不是当前实例。".to_string())?;
        running.stdin.clone()
    };
    let mut stdin = stdin.lock().unwrap_or_else(|e| e.into_inner());
    writeln!(stdin, "{line}").map_err(|error: std::io::Error| error.to_string())?;
    stdin.flush().map_err(|error: std::io::Error| error.to_string())
}

fn stop_running(state: &Mutex<Option<Running>>, generation: u64) {
    let running = {
        let mut lock = state.lock().unwrap_or_else(|e| e.into_inner());
        if lock.as_ref().map(|running| running.generation) == Some(generation) {
            lock.take()
        } else {
            None
        }
    };
    if let Some(running) = running {
        drop(running.stdin);
        let mut child = running.child;
        terminate(&mut child);
    }
}

fn run_model_list(mut cmd: Command, timeout: Duration) -> Result<Vec<AgyModel>, String> {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Antigravity CLI 启动失败：{error}"))?;
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let errors = thread::spawn(move || drain_stderr(stderr));
    let output = thread::spawn(move || {
        let mut text = String::new();
        let _ = BufReader::new(stdout).read_to_string(&mut text);
        text
    });

    let start = Instant::now();
    loop {
        if output.is_finished() {
            break;
        }
        if start.elapsed() >= timeout {
            terminate(&mut child);
            return Err("获取 Antigravity 模型列表超时。".to_string());
        }
        thread::sleep(Duration::from_millis(20));
    }
    let _ = child.wait();

    let text = output.join().unwrap_or_default();
    let models: Vec<AgyModel> = text
        .lines()
        .filter_map(|line| {
            let (id, name) = line.split_once('\t')?;
            let id = id.trim();
            if id.is_empty() {
                return None;
            }
            Some(AgyModel { id: id.to_string(), name: name.trim().to_string() })
        })
        .collect();
    if models.is_empty() {
        let detail = errors.join().unwrap_or_default();
        let combined = format!("{} {}", text.trim(), detail.trim());
        let message = combined.to_ascii_lowercase();
        if message.contains("please sign in") || message.contains("launch the cli without arguments to sign in") {
            return Err("请先在终端运行 agy 并登录 Google 账号，然后重试。".to_string());
        }
        let tail: String = combined.trim().chars().take(300).collect();
        return Err(if tail.is_empty() {
            "Antigravity 没有返回模型列表。".to_string()
        } else {
            format!("Antigravity 没有返回模型列表：{tail}")
        });
    }
    Ok(models)
}

#[tauri::command(async)]
pub fn agy_start(app: tauri::AppHandle, state: tauri::State<'_, Agy>) -> Result<u64, String> {
    let dirs = search_dirs();
    let binary = executable(&dirs, "agy").ok_or("未找到 agy，请先安装 Antigravity CLI。")?;
    let mut cmd = Command::new(binary);
    cmd.arg("acp")
        .current_dir(env::temp_dir())
        .env("PATH", env::join_paths(dirs).map_err(|error| error.to_string())?);
    let (generation, stdout, stderr) = spawn_running(&state.0, cmd)?;
    let app = app.clone();
    let app_reap = app.clone();
    forward(generation, stdout, stderr, move |generation, line, exit| {
        use tauri::{Emitter, Manager};
        if let Some(line) = line {
            let _ = app.emit("agy://event", json!({ "generation": generation, "line": line }));
        }
        if let Some(exit) = exit {
            if let Some(agy_state) = app_reap.try_state::<Agy>() {
                stop_running(&agy_state.0, generation);
            }
            let _ = app.emit("agy://event", json!({ "generation": generation, "exit": exit }));
        }
    });
    Ok(generation)
}

#[tauri::command(async)]
pub fn agy_send(generation: u64, line: String, state: tauri::State<'_, Agy>) -> Result<(), String> {
    send_line(&state.0, generation, &line)
}

#[tauri::command(async)]
pub fn agy_stop(generation: u64, state: tauri::State<'_, Agy>) {
    stop_running(&state.0, generation);
}

#[tauri::command]
pub async fn agy_model_list() -> Result<Vec<AgyModel>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let dirs = search_dirs();
        let binary = executable(&dirs, "agy").ok_or("未找到 agy，请先安装 Antigravity CLI。")?;
        let mut cmd = Command::new(binary);
        cmd.arg("models").env("PATH", env::join_paths(dirs).map_err(|error| error.to_string())?);
        run_model_list(cmd, Duration::from_secs(30))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Ends whatever process is running, regardless of generation. Called once on normal app exit;
/// an abnormal exit is covered by the process seeing its stdin pipe close.
pub fn stop_on_exit(app: &tauri::AppHandle) {
    use tauri::Manager;
    let Some(state) = app.try_state::<Agy>() else { return };
    let running = state.0.lock().unwrap_or_else(|e| e.into_inner()).take();
    if let Some(running) = running {
        drop(running.stdin);
        let mut child = running.child;
        terminate(&mut child);
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex as StdMutex};
    use std::time::{Duration as StdDuration, Instant as StdInstant};

    #[test]
    fn drains_stderr_to_eof_and_keeps_only_the_tail() {
        let mut data = vec![b'x'; STDERR_TAIL_LIMIT * 3];
        data.extend_from_slice(b"final error");
        let mut input = data.as_slice();
        let tail = drain_stderr(&mut input);
        assert!(input.is_empty());
        assert_eq!(tail.len(), STDERR_TAIL_LIMIT);
        assert!(tail.ends_with("final error"));
    }

    fn wait_until<F: Fn() -> bool>(check: F) {
        let start = StdInstant::now();
        while !check() {
            assert!(start.elapsed() < StdDuration::from_secs(5), "timed out waiting");
            thread::sleep(StdDuration::from_millis(10));
        }
    }

    type Seen = Arc<StdMutex<Vec<(u64, Option<String>, Option<String>)>>>;

    fn sink(seen: &Seen) -> impl Fn(u64, Option<&str>, Option<&str>) + Send + 'static {
        let seen = seen.clone();
        move |generation, line, exit| {
            seen.lock().unwrap().push((generation, line.map(str::to_string), exit.map(str::to_string)));
        }
    }

    #[test]
    fn forwards_each_line_and_sends_exit_with_stderr_tail_last() {
        let state = Mutex::new(None);
        let mut cmd = Command::new("/bin/sh");
        cmd.arg("-c").arg("echo one; echo two; echo 'bad thing happened' >&2; exit 0");
        let (generation, stdout, stderr) = spawn_running(&state, cmd).unwrap();
        let seen: Seen = Arc::new(StdMutex::new(Vec::new()));
        forward(generation, stdout, stderr, sink(&seen));
        wait_until(|| seen.lock().unwrap().last().is_some_and(|(_, _, exit)| exit.is_some()));

        let events = seen.lock().unwrap().clone();
        assert_eq!(events[0], (generation, Some("one".into()), None));
        assert_eq!(events[1], (generation, Some("two".into()), None));
        assert_eq!(events.len(), 3);
        assert_eq!(events[2].0, generation);
        assert!(events[2].1.is_none());
        assert!(events[2].2.as_deref().unwrap().contains("bad thing happened"), "{:?}", events[2]);
    }

    #[test]
    fn old_generation_sends_are_rejected_but_the_current_one_works() {
        let state = Mutex::new(None);
        let (gen1, _out1, _err1) = spawn_running(&state, Command::new("/bin/cat")).unwrap();
        let (gen2, _out2, _err2) = spawn_running(&state, Command::new("/bin/cat")).unwrap();
        assert_ne!(gen1, gen2);
        assert!(send_line(&state, gen1, r#"{"a":1}"#).is_err());
        assert!(send_line(&state, gen2, r#"{"a":1}"#).is_ok());
        stop_running(&state, gen2);
    }

    #[test]
    fn generation_increases_even_after_stop() {
        let state = Mutex::new(None);
        let (first, _, _) = spawn_running(&state, Command::new("/bin/cat")).unwrap();
        stop_running(&state, first);
        let (next, _, _) = spawn_running(&state, Command::new("/bin/cat")).unwrap();
        stop_running(&state, next);
        assert!(next > first);
    }

    #[test]
    fn rejects_multiline_and_non_object_sends() {
        let state = Mutex::new(None);
        let (generation, _stdout, _stderr) = spawn_running(&state, Command::new("/bin/cat")).unwrap();
        assert!(send_line(&state, generation, "not json").is_err());
        assert!(send_line(&state, generation, "line1\nline2").is_err());
        assert!(send_line(&state, generation, "[1,2,3]").is_err());
        assert!(send_line(&state, generation, "").is_err());
        assert!(send_line(&state, generation, r#"{"a":1}"#).is_ok());
        stop_running(&state, generation);
    }

    #[test]
    fn stop_ends_the_whole_process_group_including_descendants() {
        let state = Mutex::new(None);
        let mut cmd = Command::new("/bin/sh");
        cmd.arg("-c").arg("/bin/sleep 30 & echo $!; wait");
        let (generation, stdout, stderr) = spawn_running(&state, cmd).unwrap();
        drop(stderr);
        let mut reader = BufReader::new(stdout);
        let mut pid_line = String::new();
        reader.read_line(&mut pid_line).unwrap();
        let pid = pid_line.trim();
        let alive = |pid: &str| std::process::Command::new("kill").args(["-0", pid]).status().unwrap().success();
        wait_until(|| alive(pid));

        stop_running(&state, generation);
        wait_until(|| !alive(pid));
    }

    #[test]
    fn parses_tab_separated_model_list() {
        let mut cmd = Command::new("/bin/sh");
        cmd.arg("-c").arg(
            "printf 'example-model-high\\tExample Model (High)\\nbad-line-no-tab\\nexample-model-low\\tExample Model (Low)\\n'",
        );
        let models = run_model_list(cmd, Duration::from_secs(5)).unwrap();
        assert_eq!(
            models,
            vec![
                AgyModel { id: "example-model-high".into(), name: "Example Model (High)".into() },
                AgyModel { id: "example-model-low".into(), name: "Example Model (Low)".into() },
            ]
        );
    }

    #[test]
    fn explains_how_to_sign_in_when_listing_models_requires_login() {
        let mut cmd = Command::new("/bin/sh");
        cmd.arg("-c").arg(
            "echo 'Fetching available models...'; echo 'Error: Please sign in to view available models. Launch the CLI without arguments to sign in.' >&2; exit 1",
        );
        let error = run_model_list(cmd, Duration::from_secs(5)).unwrap_err();
        assert_eq!(error, "请先在终端运行 agy 并登录 Google 账号，然后重试。");
    }

    #[test]
    fn reports_an_error_when_the_model_list_is_empty() {
        let mut cmd = Command::new("/bin/sh");
        cmd.arg("-c").arg("echo 'no tabs here' >&2");
        let error = run_model_list(cmd, Duration::from_secs(5)).unwrap_err();
        assert!(error.contains("没有返回模型列表"), "{error}");
    }

    #[test]
    fn model_list_times_out_on_a_hanging_process() {
        let mut cmd = Command::new("/bin/sleep");
        cmd.arg("30");
        let error = run_model_list(cmd, Duration::from_millis(50)).unwrap_err();
        assert!(error.contains("超时"), "{error}");
    }

    #[test]
    fn tail_text_keeps_only_the_last_lines_and_chars() {
        assert_eq!(tail_text("a\n\nb\nc\nd\n", 2, 100), "c d");
        assert_eq!(tail_text(&"x".repeat(500), 3, 10), "x".repeat(10));
    }
}
