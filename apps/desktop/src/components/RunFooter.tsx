import { useEffect, useState } from "react";
import type { RunState } from "../types/app";
import { formatElapsed } from "../utils/misc";

/** Live elapsed time while a run is going. */
export function RunElapsed({ since }: { since?: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [since]);
  if (!since) return null;
  return <span className="run-elapsed">{formatElapsed(Math.max(0, now - since))}</span>;
}

/** One closing line for a finished run: time, tool calls, changed files. */
export function RunSummary({ run }: { run: NonNullable<RunState["lastRun"]> }) {
  const parts = [
    run.failed ? "运行失败" : undefined,
    run.durationMs > 0 ? `用时 ${formatElapsed(run.durationMs)}` : undefined,
    run.tools > 0 ? `${run.tools} 次工具调用` : undefined,
    run.files > 0 ? `改动 ${run.files} 个文件` : undefined
  ].filter(Boolean);
  return <div className="run-summary-line" data-failed={run.failed || undefined}>{parts.join(" · ")}</div>;
}
