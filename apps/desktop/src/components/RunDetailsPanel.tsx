import { useMemo, useState } from "react";
import { liveSummary, type RunState, type TaskRun } from "../types/app";
import { eventCategory as category, RECENT_EVENT_LIMIT, summarizeEvents, toolInputLabel } from "../utils/transcript";
import { formatElapsed, getStatusLabel } from "../utils/misc";
import "./inspector.css";
import { XIcon } from "./Icons";

type RunDetailsPanelProps = {
  cwd?: string;
  modelLabel: string;
  runState: RunState;
  taskRun?: TaskRun;
  title: string;
  onClose?: () => void;
};

const PAGE = 20;
const filters = { total: "全部", tools: "工具", approvals: "审批", errors: "错误" };
type Filter = keyof typeof filters;

/** What happened during the latest run, for finding out why something went wrong. */
export function RunDetailsPanel({ cwd, modelLabel, runState, taskRun, title, onClose }: RunDetailsPanelProps) {
  const [filter, setFilter] = useState<Filter>("total");
  const [limit, setLimit] = useState(PAGE);
  const summary = runState[liveSummary];
  const stats = useMemo(() => (summary ?? summarizeEvents(runState.events)).stats, [summary, runState.events]);
  const rows = useMemo(() => timeline(runState.events), [runState.events]);
  const matching = filter === "total" ? rows : rows.filter(row => row.kind === filter);
  const visible = matching.slice(-limit).reverse();
  const last = runState.lastRun;
  const facts = [
    last && last.durationMs > 0 && `用时 ${formatElapsed(last.durationMs)}`,
    stats.tools > 0 && `${stats.tools} 次工具调用`,
    !!last?.files && `改动 ${last.files} 个文件`
  ].filter(Boolean);

  return (
    <aside className="run-details-panel inspector" aria-label="运行详情">
      {onClose && <header className="run-details-header">
        <div>
          <span>运行详情</span>
          <strong title={title}>{title}</strong>
        </div>
        <button className="run-details-close" type="button" onClick={onClose} title="关闭运行详情" aria-label="关闭运行详情">
          <XIcon size={16} />
        </button>
      </header>}

      <section className="run-overview" aria-label="概况">
        <div className="run-overview-head">
          <span className="run-status-pill" data-status={runState.status}>{getStatusLabel(runState.status)}</span>
          {facts.length > 0 && <span>{facts.join(" · ")}</span>}
        </div>
        {runState.status === "error" && runState.error && <pre className="run-overview-error">{runState.error}</pre>}
        <dl>
          <dt>模型</dt><dd>{modelLabel}</dd>
          <dt>目录</dt><dd>{cwd || "未设置"}</dd>
        </dl>
        <details className="run-technical">
          <summary>技术信息</summary>
          <dl>
            <dt>会话 ID</dt><dd className="mono">{runState.sessionId ?? "未建立"}</dd>
            {taskRun && <><dt>运行 ID</dt><dd className="mono">{taskRun.id}</dd></>}
          </dl>
        </details>
      </section>

      <section className="run-timeline" aria-label="运行过程">
        <header>
          <h3>运行过程</h3>
          {stats.total > 0 && <div role="group" aria-label="筛选运行过程">
            {(Object.keys(filters) as Filter[]).filter(key => key === "total" || stats[key] > 0).map(key => (
              <button key={key} type="button" aria-pressed={filter === key} onClick={() => { setFilter(key); setLimit(PAGE); }}>
                {filters[key]}{key !== "total" && <b>{stats[key]}</b>}
              </button>
            ))}
          </div>}
        </header>
        {visible.length > 0 ? (
          <ol>
            {visible.map(row => (
              <li key={row.key}>
                <details data-kind={row.kind} data-failed={row.failed || undefined}>
                  <summary>
                    <strong>{row.label}</strong>
                    {row.detail && <span title={row.detail}>{row.detail}</span>}
                    {row.count > 1 && <em>×{row.count}</em>}
                  </summary>
                  <code>{eventPreview(row.event)}</code>
                </details>
              </li>
            ))}
          </ol>
        ) : (
          <p className="run-timeline-empty">{stats.total
            ? "没有匹配的记录。"
            : "暂无记录。运行开始后会显示在这里，重启应用后不保留。"}</p>
        )}
        {matching.length > limit && (
          <button type="button" className="run-timeline-more" onClick={() => setLimit(limit + PAGE * 2)}>显示更早的 {matching.length - limit} 条</button>
        )}
        {stats.total > runState.events.length && (
          <p className="run-timeline-note">只保留最近 {RECENT_EVENT_LIMIT} 条事件，更早的过程不在这里显示。</p>
        )}
      </section>
    </aside>
  );
}

type Row = { key: number; kind: Filter; label: string; detail?: string; failed?: boolean; count: number; event: unknown };

/** One row per step; a run of streamed fragments is a single row. */
function timeline(events: unknown[]): Row[] {
  const tools = new Map<string, string>();
  const rows: Row[] = [];
  events.forEach((event, key) => {
    const step = describe(event, tools);
    const last = rows.at(-1);
    if (last && step.merge && last.label === step.label && last.detail === step.detail) {
      last.count++;
      last.event = event;
      return;
    }
    rows.push({ key, kind: category(event), count: 1, event, label: step.label, detail: step.detail, failed: step.failed });
  });
  return rows;
}

function describe(event: unknown, tools: Map<string, string>): { label: string; detail?: string; failed?: boolean; merge?: boolean } {
  const id = text(event, "toolUseId");
  const tool = id && tools.get(id);
  switch (text(event, "type")) {
    case "session_start": return { label: "会话开始", merge: true };
    case "text_delta": return { label: "输出正文", merge: true };
    case "tool_start": {
      const name = text(event, "name") ?? "未知工具";
      const target = toolInputLabel(name, (event as { input?: unknown }).input);
      if (id) tools.set(id, name);
      return { label: "调用工具", detail: target && target !== name ? `${name} · ${target}` : name };
    }
    case "tool_delta": return { label: "工具输出", detail: tool, merge: true };
    case "tool_stop": {
      const failed = (event as { isError?: unknown }).isError === true;
      return { label: failed ? "工具失败" : "工具完成", detail: tool, failed };
    }
    case "approval_request": return { label: "请求审批", detail: text(event, "toolName") };
    case "result": {
      const subtype = text(event, "subtype");
      const failed = !!subtype?.startsWith("error");
      return { label: failed ? "运行失败" : "运行结束", detail: failed ? subtype : undefined, failed };
    }
    case "error": return { label: "错误", detail: text(event, "message"), failed: true };
    case "sdk_message": return { label: "系统消息", detail: text(event, "messageType"), merge: true };
    default: return { label: "其他事件", detail: text(event, "type") };
  }
}

function eventPreview(event: unknown): string {
  try {
    const json = JSON.stringify(event, null, 2);
    return json.length > 4096 ? json.slice(0, 4096) + "…" : json;
  } catch {
    return String(event);
  }
}

function text(value: unknown, key: string): string | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === "string" && field.trim() ? field : undefined;
}
