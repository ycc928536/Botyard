import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauriRuntime } from "../utils/botStore";

export type TerminalCommandEntry = {
  id: string;
  command: string;
  stdout: string;
  stderr: string;
  exitCode?: number;
  durationMs: number;
  running?: boolean;
  stopped?: boolean;
  truncated?: boolean;
};

type CommandResult = { stdout: string; stderr: string; exitCode: number; durationMs: number; cwd: string };
type OutputPayload = { runId: string; stream: "stdout" | "stderr"; chunk: string; truncated?: boolean };
type ExitPayload = { runId: string; exitCode: number; durationMs: number };

// Strip basic ANSI escape codes so terminal output reads cleanly inside the light/dark UI.
function stripAnsi(text: string): string {
  return text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "");
}

export type TerminalSession = ReturnType<typeof useTerminalSession>;

/**
 * Owns built-in terminal run state (entries, active run, history) independently of whatever UI
 * displays it. Call this once from a component that always stays mounted (e.g. App) and pass the
 * result down as a prop, so hiding or closing the terminal UI never loses a still-running
 * command's output or the ability to stop it — only unmounting the owner would.
 */
export function useTerminalSession() {
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [entries, setEntries] = useState<TerminalCommandEntry[]>([]);
  const [history, setHistory] = useState<string[]>([]);
  const running = activeRunId !== null;

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlistenOut: (() => void) | undefined;
    let unlistenExit: (() => void) | undefined;

    void listen<OutputPayload>("terminal_output", event => {
      const { runId, stream, chunk, truncated } = event.payload;
      const clean = stripAnsi(chunk);
      setEntries(prev => prev.map(entry => entry.id !== runId ? entry : {
        ...entry,
        stdout: stream === "stdout" ? entry.stdout + clean : entry.stdout,
        stderr: stream === "stderr" ? entry.stderr + clean : entry.stderr,
        ...(truncated ? { truncated: true } : {})
      }));
    }).then(fn => { if (disposed) fn(); else unlistenOut = fn; }).catch(() => undefined);

    void listen<ExitPayload>("terminal_exit", event => {
      const { runId, exitCode, durationMs } = event.payload;
      setEntries(prev => prev.map(entry => entry.id !== runId ? entry : {
        ...entry,
        exitCode,
        durationMs,
        running: false
      }));
      setActiveRunId(current => (current === runId ? null : current));
    }).then(fn => { if (disposed) fn(); else unlistenExit = fn; }).catch(() => undefined);

    return () => {
      disposed = true;
      unlistenOut?.();
      unlistenExit?.();
    };
  }, []);

  async function stop() {
    if (!activeRunId) return;
    // The exit event can arrive before the cancellation call resolves.
    function markStopped(stopped: boolean) {
      setEntries(prev => prev.map(entry => entry.id === activeRunId ? { ...entry, stopped } : entry));
    }
    markStopped(true);
    try {
      await invoke("cancel_workspace_command", { runId: activeRunId });
    } catch {
      markStopped(false);
    }
  }

  async function execute(cwd: string, raw: string) {
    const trimmed = raw.trim();
    if (!trimmed || running) return;
    if (trimmed === "clear") {
      setEntries([]);
      return;
    }
    const id = `cmd-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
    setActiveRunId(id);
    setHistory(prev => [trimmed, ...prev.filter(item => item !== trimmed)].slice(0, 50));

    if (isTauriRuntime()) {
      setEntries(prev => [...prev, { id, command: trimmed, stdout: "", stderr: "", durationMs: 0, running: true }]);
      try {
        await invoke("start_workspace_command", { runId: id, cwd, command: trimmed });
      } catch (error) {
        setEntries(prev => prev.map(entry => entry.id !== id ? entry : {
          ...entry,
          stderr: String(error),
          exitCode: 1,
          running: false
        }));
        setActiveRunId(null);
      }
      return;
    }

    try {
      const result = await invoke<CommandResult>("run_workspace_command", { cwd, command: trimmed });
      setEntries(prev => [
        ...prev,
        {
          id,
          command: trimmed,
          stdout: stripAnsi(result.stdout),
          stderr: stripAnsi(result.stderr),
          exitCode: result.exitCode,
          durationMs: result.durationMs,
          running: false
        }
      ]);
    } catch (error) {
      const message = error instanceof TypeError && !isTauriRuntime()
        ? "请在 Botyard 桌面端执行本地终端命令。"
        : String(error);
      setEntries(prev => [
        ...prev,
        { id, command: trimmed, stdout: "", stderr: message, exitCode: 1, durationMs: 0, running: false }
      ]);
    } finally {
      setActiveRunId(null);
    }
  }

  function clear() {
    setEntries([]);
  }

  return { entries, running, activeRunId, history, execute, stop, clear };
}
