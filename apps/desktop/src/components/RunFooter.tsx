import { useEffect, useState } from "react";
import type { RunState } from "../types/app";
import { formatElapsed } from "../utils/misc";

/** Say so once a turn has been silent this long; the sidecar gives up on its own much later. */
export const QUIET_AFTER_MS = 2 * 60_000;

type RunProgressProps = {
  retryAt?: number;
  thinking: boolean;
  /** Shown instead of "thinking" until the engine has opened its session. */
  startingLabel?: string;
  since?: number;
  /** When the agent last sent anything for this conversation. */
  lastEventAt: () => number | undefined;
  /** A running tool is expected to be quiet. */
  toolRunning: boolean;
  onStop: () => void;
  onShowDetails: () => void;
};

/** Shown under the conversation while a turn is going. */
export function RunProgress({ retryAt, thinking, startingLabel, since, lastEventAt, toolRunning, onStop, onShowDetails }: RunProgressProps) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const quietFor = now - (lastEventAt() ?? now);
  return (
    <>
      <div className="thinking-indicator">
        <span className="thinking-dots"><span /><span /><span /></span>
        <span className="thinking-label">{retryAt ? "网络连接失败，" + Math.max(0, Math.ceil((retryAt-now)/1000)) + " 秒后重试" : toolRunning ? "工具运行中…" : startingLabel ?? (thinking ? "思考中…" : "生成中…")}</span>
        {since ? <span className="run-elapsed">{formatElapsed(Math.max(0, now - since))}</span> : null}
      </div>
      {!toolRunning && quietFor >= QUIET_AFTER_MS && (
        <div className="run-quiet" role="status">
          <span>已 {Math.floor(quietFor / 60_000)} 分钟没有新内容，模型可能仍在思考，也可能卡住了。</span>
          <button type="button" onClick={onShowDetails}>运行详情</button>
          <button type="button" onClick={onStop}>停止运行</button>
        </div>
      )}
    </>
  );
}

function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (tokens >= 1000) return `${(tokens / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(tokens);
}

function formatClockTime(timestamp: number): string {
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** One closing line for a finished run: time, tool calls, changed files, context % and tokens. A failure has its own card. */
export function RunSummary({ run, filesListed }: { run: NonNullable<RunState["lastRun"]>; filesListed?: boolean }) {
  const parts = [
    run.costUsd !== undefined ? "模型报告 $" + run.costUsd.toFixed(4) : undefined,
    run.durationMs > 0 ? `用时 ${formatElapsed(run.durationMs)}` : undefined,
    run.tools > 0 ? `${run.tools} 次工具调用` : undefined,
    !filesListed && run.files > 0 ? `改动 ${run.files} 个文件` : undefined,
    run.contextPct !== undefined && run.contextPct > 0 ? `${run.contextPct}%` : undefined,
    run.tokens !== undefined && run.tokens > 0 ? formatCompactTokens(run.tokens) : undefined
  ].filter(Boolean);
  if (!parts.length) return null;
  return (
    <div className="run-summary-line" data-failed={run.failed || undefined}>
      <span className="run-summary-metrics">
        {!run.failed && (
          <svg className="run-summary-check" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 8.5l3.2 3.2L13 4.8" />
          </svg>
        )}
        <span>{parts.join(" · ")}</span>
      </span>
      {run.finishedAt ? <time className="run-summary-time" dateTime={new Date(run.finishedAt).toISOString()}>{formatClockTime(run.finishedAt)}</time> : null}
    </div>
  );
}
