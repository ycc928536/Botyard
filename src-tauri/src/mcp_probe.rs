//! Starts a configured MCP server once to check that it answers and how many tools it has.
use crate::agent_cli::{executable, search_dirs, terminate};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    env,
    io::{BufRead, BufReader, Read, Write},
    path::PathBuf,
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

/// `npx` and `uvx` may have to download the server first.
const TIMEOUT: Duration = Duration::from_secs(45);
const STDERR_LIMIT: u64 = 64 * 1024;

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct McpProbe {
    ok: bool,
    tool_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[tauri::command]
pub async fn probe_mcp_server(command: String, args: Vec<String>, env: BTreeMap<String, String>) -> McpProbe {
    tauri::async_runtime::spawn_blocking(move || match probe(&command, &args, &env, TIMEOUT) {
        Ok(tool_count) => McpProbe { ok: true, tool_count, error: None },
        Err(error) => McpProbe { ok: false, tool_count: 0, error: Some(error) },
    })
    .await
    .unwrap_or_else(|e| McpProbe { ok: false, tool_count: 0, error: Some(e.to_string()) })
}

fn probe(command: &str, args: &[String], vars: &BTreeMap<String, String>, timeout: Duration) -> Result<usize, String> {
    let dirs = search_dirs();
    let program = if command.contains('/') { Some(PathBuf::from(command)) } else { executable(&dirs, command) }
        .ok_or_else(|| format!("未找到命令 {command}，请先安装或填写完整路径"))?;
    let mut cmd = Command::new(program);
    cmd.args(args)
        // An app opened from the Dock has a minimal PATH, and npx needs to find node.
        .env("PATH", env::join_paths(&dirs).map_err(|error| error.to_string())?)
        .envs(vars)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd.spawn().map_err(|error| format!("启动失败：{error}"))?;
    let mut stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let errors = thread::spawn(move || {
        // Always drain stderr to EOF so a verbose MCP server cannot deadlock on a full pipe.
        let mut bytes = Vec::new();
        let mut buf = [0u8; 4096];
        let mut reader = stderr;
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let remaining = (STDERR_LIMIT as usize).saturating_sub(bytes.len());
                    if remaining > 0 {
                        bytes.extend_from_slice(&buf[..n.min(remaining)]);
                    }
                }
            }
        }
        String::from_utf8_lossy(&bytes).into_owned()
    });
    let (sender, lines) = mpsc::channel();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if sender.send(line).is_err() {
                break;
            }
        }
    });

    let result = handshake(&mut stdin, &lines, Instant::now() + timeout);
    // Also ends the group, so launchers such as npx do not leave their server behind.
    terminate(&mut child);
    result.map_err(|failure| match failure {
        Failure::Reported(message) => message,
        Failure::TimedOut => format!("连接超时（{} 秒内未完成握手）", timeout.as_secs()),
        Failure::Exited => {
            let output = errors.join().unwrap_or_default();
            let detail: Vec<_> = output.lines().map(str::trim).filter(|line| !line.is_empty()).collect();
            let tail = detail[detail.len().saturating_sub(3)..].join(" ");
            let tail: String = tail.chars().take(300).collect();
            format!("进程已退出，未完成握手{}{tail}", if tail.is_empty() { "" } else { "：" })
        }
    })
}

enum Failure {
    Reported(String),
    TimedOut,
    Exited,
}

/// MCP over stdio is one JSON-RPC message per line.
fn handshake(stdin: &mut impl Write, lines: &mpsc::Receiver<String>, deadline: Instant) -> Result<usize, Failure> {
    send(stdin, json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
        "protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": { "name": "botyard", "version": env!("CARGO_PKG_VERSION") }
    }}))?;
    let server = answer(lines, 1, deadline)?;
    send(stdin, json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }))?;
    // A server may offer only prompts or resources.
    if server["capabilities"].get("tools").is_none() {
        return Ok(0);
    }
    send(stdin, json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {} }))?;
    let tools = answer(lines, 2, deadline)?;
    Ok(tools["tools"].as_array().map_or(0, Vec::len))
}

fn send(stdin: &mut impl Write, message: Value) -> Result<(), Failure> {
    writeln!(stdin, "{message}").and_then(|()| stdin.flush()).map_err(|_| Failure::Exited)
}

/// Skips log lines, notifications and server requests until the reply to `id` arrives.
fn answer(lines: &mpsc::Receiver<String>, id: u64, deadline: Instant) -> Result<Value, Failure> {
    loop {
        let line = lines.recv_timeout(deadline.saturating_duration_since(Instant::now())).map_err(|error| match error {
            mpsc::RecvTimeoutError::Timeout => Failure::TimedOut,
            mpsc::RecvTimeoutError::Disconnected => Failure::Exited,
        })?;
        let Ok(mut message) = serde_json::from_str::<Value>(&line) else { continue };
        if message["id"].as_u64() != Some(id) || message.get("method").is_some() {
            continue;
        }
        if let Some(error) = message.get("error") {
            let text = error["message"].as_str().map_or_else(|| error.to_string(), str::to_string);
            return Err(Failure::Reported(text.chars().take(400).collect()));
        }
        return Ok(message["result"].take());
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn run(script: &str, timeout: Duration) -> Result<usize, String> {
        let vars = BTreeMap::from([("MARK".to_string(), "ok".to_string())]);
        probe("/bin/sh", &["-c".into(), script.into()], &vars, timeout)
    }

    #[test]
    fn counts_tools_from_newline_delimited_replies() {
        let script = r#"read a; [ "$MARK" = ok ] || exit 1
            echo starting; echo '{"jsonrpc":"2.0","method":"notifications/message"}'
            echo '{"jsonrpc":"2.0","id":1,"result":{"capabilities":{"tools":{}}}}'
            read b; read c; echo '{"jsonrpc":"2.0","id":2,"result":{"tools":[{},{}]}}'; sleep 30"#;
        assert_eq!(run(script, Duration::from_secs(5)), Ok(2));
    }

    #[test]
    fn explains_errors_exits_timeouts_and_missing_commands() {
        let reported = run(r#"read a; echo '{"jsonrpc":"2.0","id":1,"error":{"message":"bad key"}}'; sleep 30"#, Duration::from_secs(5));
        assert_eq!(reported, Err("bad key".into()));
        assert!(run("read a; echo 'missing module' >&2; exit 1", Duration::from_secs(5)).unwrap_err().contains("missing module"));
        assert!(run("sleep 30", Duration::from_millis(100)).unwrap_err().contains("超时"));
        assert!(probe("no-such-mcp-command", &[], &BTreeMap::new(), Duration::from_secs(1)).unwrap_err().contains("未找到命令"));
    }
}
