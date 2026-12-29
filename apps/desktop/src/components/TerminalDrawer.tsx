import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TerminalSession } from "../hooks/useTerminalSession";
import "./terminalDrawer.css";

const QUICK_COMMANDS = ["git status -s", "git diff --stat", "ls -la"];

type TerminalDrawerProps = {
  cwd: string;
  session: TerminalSession;
  /** False while this terminal is hidden (another tab, another directory): never steals focus. */
  active?: boolean;
  onClose: () => void;
  onOpenExternal?: () => void;
};

export function TerminalDrawer({ cwd, session, active = true, onClose, onOpenExternal }: TerminalDrawerProps) {
  const { entries, running, history, execute, stop, clear } = session;
  const [command, setCommand] = useState("");
  const [historyIndex, setHistoryIndex] = useState(-1);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const wasRunning = useRef(running);

  useEffect(() => {
    if (active) inputRef.current?.focus();
  }, [cwd, active]);

  // Refocus once the input is actually re-enabled (disabled={running} only clears on this
  // render), not synchronously when the command finishes — the input is still disabled then.
  useLayoutEffect(() => {
    if (active && wasRunning.current && !running) inputRef.current?.focus();
    wasRunning.current = running;
  }, [running, active]);

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [entries, running]);

  async function run(raw: string) {
    const trimmed = raw.trim();
    if (trimmed === "clear") {
      clear();
      setCommand("");
      return;
    }
    setCommand("");
    setHistoryIndex(-1);
    await execute(cwd, raw);
  }

  return (
    <section className="terminal-drawer" aria-label="内置终端">
      <div className="terminal-drawer-actions" role="group" aria-label="终端操作">
        {QUICK_COMMANDS.map(preset => (
          <button
            key={preset}
            type="button"
            className="terminal-preset-btn"
            disabled={running}
            onClick={() => { void run(preset); }}
          >
            {preset}
          </button>
        ))}
        {running && (
          <button type="button" className="terminal-stop-btn" onClick={() => { void stop(); }}>
            停止
          </button>
        )}
        {entries.length > 0 && !running && (
          <button type="button" className="terminal-action-btn" onClick={() => clear()}>
            清空
          </button>
        )}
        {onOpenExternal && (
          <button type="button" className="terminal-action-btn" onClick={onOpenExternal}>
            外部终端
          </button>
        )}
      </div>

      <div className="terminal-drawer-log" ref={logRef}>
        {entries.length === 0 ? (
          <p className="terminal-empty">在当前工作区目录直接流式运行命令（支持 ↑/↓ 历史、随时停止、输入 <code>clear</code> 清屏，快捷键 <code>⌃`</code> 收起）。</p>
        ) : entries.map(entry => (
          <div className="terminal-entry" key={entry.id}>
            <div className="terminal-entry-head">
              <code>$ {entry.command}</code>
              {entry.running ? (
                <span className="terminal-exit live">运行中</span>
              ) : entry.stopped ? (
                <span className="terminal-exit stopped">已停止</span>
              ) : entry.exitCode !== undefined ? (
                <span className={entry.exitCode === 0 ? "terminal-exit ok" : "terminal-exit err"}>
                  {entry.exitCode === 0 ? "0" : `退出 ${entry.exitCode}`}
                </span>
              ) : null}
              {entry.durationMs > 0 && <small>{entry.durationMs < 1000 ? `${entry.durationMs}ms` : `${(entry.durationMs / 1000).toFixed(1)}s`}</small>}
            </div>
            {entry.stdout && <pre className="terminal-stdout">{entry.stdout}</pre>}
            {entry.stderr && <pre className="terminal-stderr">{entry.stderr}</pre>}
            {entry.truncated && <p className="terminal-truncated-note">输出过多，仅显示前 256KB</p>}
          </div>
        ))}
      </div>

      <form
        className="terminal-drawer-input"
        onSubmit={event => {
          event.preventDefault();
          void run(command);
        }}
      >
        <span className="terminal-prompt" aria-hidden="true">$</span>
        <input
          ref={inputRef}
          aria-label="终端命令输入"
          title={cwd}
          placeholder={running ? "命令运行中，可点击右上角「停止」中止…" : "输入命令后按 Enter 执行…"}
          disabled={running}
          value={command}
          onChange={e => setCommand(e.target.value)}
          onKeyDown={event => {
            if (event.key === "ArrowUp" && history.length > 0) {
              event.preventDefault();
              const next = Math.min(history.length - 1, historyIndex + 1);
              setHistoryIndex(next);
              setCommand(history[next] ?? "");
            } else if (event.key === "ArrowDown" && historyIndex >= 0) {
              event.preventDefault();
              const next = historyIndex - 1;
              setHistoryIndex(next);
              setCommand(next >= 0 ? (history[next] ?? "") : "");
            } else if (event.key === "Escape") {
              event.stopPropagation();
              onClose();
            }
          }}
        />
        {running ? (
          <button type="button" className="terminal-input-stop" onClick={() => { void stop(); }}>停止</button>
        ) : (
          <button type="submit" disabled={!command.trim()}>运行</button>
        )}
      </form>
    </section>
  );
}
