import { useMemo, useState } from "react";
import type { AgentEvent } from "../services/agentClient";
import { liveSummary, type RunState, type TaskRun } from "../types/app";
import { eventCategory as category, RECENT_EVENT_LIMIT, summarizeEvents } from "../utils/transcript";
import { getStatusLabel } from "../utils/misc";
import "./inspector.css";
import { XIcon } from "./Icons";

type RunDetailsPanelProps = {
  cwd?: string;
  modelLabel: string;
  runState: RunState;
  taskRun?: TaskRun;
  title: string;
  onClose: () => void;
};

const filters = {
  total: "事件",
  tools: "工具调用",
  approvals: "审批请求",
  errors: "错误"
};
type Filter = keyof typeof filters;

export function RunDetailsPanel({
  cwd,
  modelLabel,
  runState,
  taskRun,
  title,
  onClose
}: RunDetailsPanelProps) {
  const [filter, setFilter] = useState<Filter>("total");
  const [limit, setLimit] = useState(12);
  const summary = runState[liveSummary];
  const stats = useMemo(() => (summary ?? summarizeEvents(runState.events)).stats, [summary, runState.events]);
  const { recentEvents, available } = useMemo(() => {
    const events = filter === "total" ? runState.events : runState.events.filter(event => category(event) === filter);
    return { recentEvents: events.slice(-limit).reverse(), available: events.length };
  }, [runState.events, filter, limit]);
  return (
    <aside className="run-details-panel inspector" aria-label="运行详情">
      <header className="run-details-header">
        <div>
          <span>运行详情</span>
          <strong>{title}</strong>
        </div>
        <button className="run-details-close" type="button" onClick={onClose} title="关闭运行详情" aria-label="关闭运行详情">
          <XIcon size={16} />
        </button>
      </header>

      <section className="run-details-section">
        <dl className="run-details-meta">
          <div>
            <dt>状态</dt>
            <dd className="run-details-status" data-status={runState.status}>{getStatusLabel(runState.status)}</dd>
          </div>
          <div>
            <dt>会话 ID</dt>
            <dd className="mono" title={runState.sessionId}>{runState.sessionId ?? "未建立"}</dd>
          </div>
          <div>
            <dt>模型</dt>
            <dd title={modelLabel}>{modelLabel}</dd>
          </div>
          <div>
            <dt>目录</dt>
            <dd className="mono" title={cwd}>{cwd || "未设置"}</dd>
          </div>
          {taskRun ? (
            <div>
              <dt>Run ID</dt>
              <dd className="mono" title={taskRun.id}>{taskRun.id}</dd>
            </div>
          ) : null}
        </dl>
      </section>

      <section className="run-details-section run-details-events">
        <div className="run-details-stats">
          {(Object.keys(filters) as Filter[]).map(key => (
            <button key={key} className="run-detail-stat" type="button" aria-pressed={filter === key}
              onClick={() => { setFilter(key); setLimit(12); }}>
              <span>{filters[key]}</span>
              <strong>{stats[key]}</strong>
            </button>
          ))}
        </div>
        {stats.total > runState.events.length && (
          <p>计数涵盖本次运行的全部事件。仅保留最近 {RECENT_EVENT_LIMIT} 条原始事件，对话内容不受影响。</p>
        )}
        <header>
          <span>最近事件</span>
          <small>{recentEvents.length > 0 ? `显示 ${recentEvents.length} / ${available}` : "暂无事件"}</small>
        </header>
        {recentEvents.length > 0 ? (
          <ol>
            {recentEvents.map((event, index) => (
              <li key={`${eventLabel(event)}-${index}`}>
                <details data-kind={category(event)}>
                  <summary><strong>{eventLabel(event)}</strong></summary>
                  <code>{eventPreview(event)}</code>
                </details>
              </li>
            ))}
          </ol>
        ) : (
          <p className="run-details-empty">{stats.total ? "没有匹配的事件。" : "这个线程还没有收到运行事件。"}</p>
        )}
        {available > limit && (
          <button type="button" onClick={() => setLimit(limit + 24)}>显示更早事件</button>
        )}
      </section>
    </aside>
  );
}

function eventLabel(event: unknown): string {
  if (!isAgentEvent(event)) return "unknown";
  switch (event.type) {
    case "session_start":
      return labelWithValue("session_start", stringValue(event, "sessionId"));
    case "tool_start":
      return labelWithValue("tool_start", stringValue(event, "name"));
    case "tool_delta":
      return labelWithValue("tool_delta", stringValue(event, "toolUseId"));
    case "tool_stop":
      return labelWithValue("tool_stop", stringValue(event, "toolUseId"));
    case "approval_request":
      return labelWithValue("approval_request", stringValue(event, "toolName"));
    case "result":
      return labelWithValue("result", stringValue(event, "subtype"));
    case "error":
      return labelWithValue("error", stringValue(event, "message"));
    case "text_delta":
      return "text_delta";
    case "sdk_message":
      return labelWithValue("sdk_message", stringValue(event, "messageType") ?? "message");
  }
}

function eventPreview(event: unknown): string {
  try {
    const text = JSON.stringify(event, null, 2);
    return text.length > 4096 ? text.slice(0, 4096) + "…" : text;
  } catch {
    return String(event);
  }
}

function isAgentEvent(event: unknown): event is AgentEvent {
  return typeof event === "object"
    && event !== null
    && !Array.isArray(event)
    && typeof (event as { type?: unknown }).type === "string"
    && agentEventTypes.has((event as { type: string }).type);
}

function labelWithValue(label: string, value?: string): string {
  return value ? `${label} · ${value}` : label;
}

function stringValue(value: unknown, key: string): string | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === "string" && field.trim() ? field : undefined;
}

const agentEventTypes = new Set([
  "session_start",
  "text_delta",
  "tool_start",
  "tool_delta",
  "tool_stop",
  "approval_request",
  "result",
  "error",
  "sdk_message"
]);
