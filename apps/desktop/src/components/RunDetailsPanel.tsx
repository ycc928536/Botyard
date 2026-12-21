import { useMemo, useState } from "react";
import type { AgentEvent } from "../services/agentClient";
import type { AuditRecord } from "../services/auditStore";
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
  auditRecords?: AuditRecord[];
  onRefreshAudit?: () => void;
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
  auditRecords = [],
  onRefreshAudit,
  onClose
}: RunDetailsPanelProps) {
  const [auditQuery, setAuditQuery] = useState("");
  const [audit, setAudit] = useState(false);
  const [filter, setFilter] = useState<Filter>("total");
  const [limit, setLimit] = useState(12);
  const [copyStatus, setCopyStatus] = useState("");
  const summary = runState[liveSummary];
  const stats = useMemo(() => (summary ?? summarizeEvents(runState.events)).stats, [summary, runState.events]);
  const { recentEvents, available } = useMemo(() => {
    const events = filter === "total" ? runState.events : runState.events.filter(event => category(event) === filter);
    return { recentEvents: events.slice(-limit).reverse(), available: events.length };
  }, [runState.events, filter, limit]);
  const filteredAuditRecords = useMemo(() => {
    const query = auditQuery.trim().toLowerCase();
    if (!query) return auditRecords;
    return auditRecords.filter((record) => auditRecordSearchText(record).includes(query));
  }, [auditQuery, auditRecords]);

  const copyAuditRecords = async () => {
    const text = JSON.stringify(filteredAuditRecords, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus("已复制");
    } catch {
      setCopyStatus("复制失败，请检查剪贴板权限");
    }
  };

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
            <dd>{getStatusLabel(runState.status)}</dd>
          </div>
          <div>
            <dt>会话 ID</dt>
            <dd title={runState.sessionId}>{runState.sessionId ?? "未建立"}</dd>
          </div>
          <div>
            <dt>模型</dt>
            <dd title={modelLabel}>{modelLabel}</dd>
          </div>
          <div>
            <dt>目录</dt>
            <dd title={cwd}>{cwd || "未设置"}</dd>
          </div>
          {taskRun ? (
            <div>
              <dt>Run ID</dt>
              <dd title={taskRun.id}>{taskRun.id}</dd>
            </div>
          ) : null}
        </dl>
      </section>

      <nav aria-label="详情视图">
        <button type="button" aria-pressed={!audit} onClick={() => setAudit(false)}>运行事件</button>
        <button type="button" aria-pressed={audit} onClick={() => setAudit(true)}>持久审计</button>
      </nav>
      {!audit ? (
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
      ) : (
        <section className="run-details-section run-details-events run-details-audit">
          <header>
            <span>审计记录</span>
            <small>{filteredAuditRecords.length > 0 ? `显示 ${filteredAuditRecords.length} / ${auditRecords.length}` : "暂无记录"}</small>
          </header>
          <div className="run-details-audit-toolbar">
            <input
              aria-label="搜索审计记录"
              placeholder="搜索事件、工具、payload"
              value={auditQuery}
              onChange={(event) => { setAuditQuery(event.target.value); setCopyStatus(""); }}
            />
            <button type="button" onClick={copyAuditRecords} disabled={filteredAuditRecords.length === 0}>复制审计 JSON</button>
            {onRefreshAudit ? (
              <button type="button" onClick={onRefreshAudit}>刷新</button>
            ) : null}
          </div>
          {copyStatus && <small role="status">{copyStatus}</small>}
          {filteredAuditRecords.length > 0 ? (
            <ol>
              {filteredAuditRecords.map((record) => (
                <li key={record.id}>
                  <details>
                    <summary><strong>{record.eventType}</strong> <time>{formatAuditTime(record.createdAt)}</time></summary>
                    <code>{eventPreview(record.payload)}</code>
                  </details>
                </li>
              ))}
            </ol>
          ) : (
            <p className="run-details-empty">{auditRecords.length ? "没有匹配的审计记录。" : "当前线程还没有可查询的持久审计记录。"}</p>
          )}
        </section>
      )}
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

function auditRecordSearchText(record: AuditRecord): string {
  return `${record.id} ${record.runId} ${record.threadId} ${record.eventType} ${JSON.stringify(record.payload)}`.toLowerCase();
}

function formatAuditTime(createdAt: number): string {
  if (!Number.isFinite(createdAt)) return "时间未知";
  return new Date(createdAt).toLocaleString();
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
