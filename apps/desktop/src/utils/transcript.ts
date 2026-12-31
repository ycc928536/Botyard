import { isWebSearch, webTarget } from "./webTarget";
import { updateActivity } from "./activity";
import type { AgentEvent } from "../services/agentClient";
import { liveSummary, type ApprovalDecision, type LiveEventSummary, type EventStats, type PendingApproval, type RunState, type ToolCall, type TranscriptItem } from "../types/app";
import { changedFilesFromValue, messageFromJsonValue } from "../services/agentClient";
import { redactSecrets } from "./redaction";

export function createMessage(text: string, id?: string, tone?: TranscriptItem["tone"]): TranscriptItem {
  return {
    timestamp: Date.now(),
    id: id ?? `message-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    text,
    tone
  };
}

export function createUserMessage(prompt: string): TranscriptItem {
  const { text, references } = splitPromptContext(prompt);
  return {
    ...createMessage(text, undefined, "user"),
    contextReferences: references.length > 0 ? references : undefined
  };
}

export function displayTextFromPrompt(prompt: string): string {
  return splitPromptContext(prompt).text;
}

export function appendMessage(state: RunState, text: string, tone: TranscriptItem["tone"] = "normal"): RunState {
  if (!shouldRenderMessage(text, tone)) {
    return state;
  }
  if ((tone === "error" || tone === "subtle") && hasMessageWithText(state, text)) {
    return state;
  }
  return {
    ...state,
    transcript: [...state.transcript, { ...createMessage(text), tone }]
  };
}

export function appendTextDelta(state: RunState, text: string, subagent = false): RunState {
  // Each sub-agent delta is a whole block, so it always gets its own labelled entry.
  if (subagent) {
    return { ...state, transcript: [...state.transcript, { ...createMessage(text), author: "子 Agent", subagent: true }] };
  }
  const lastMessage = state.transcript.at(-1);
  if (!lastMessage || lastMessage.subagent || (lastMessage.tone && lastMessage.tone !== "normal")) {
    return appendMessage(state, text);
  }

  return {
    ...state,
    transcript: [
      ...state.transcript.slice(0, -1),
      {
        ...lastMessage,
        text: `${lastMessage.text}${text}`
      }
    ]
  };
}

export function applyAgentEvent(state: RunState, event: AgentEvent): RunState {
  let next = reduceAgentEvent(state, event);
  if (event.type === "session_start") next = { ...next, runStartedAt: state.runStartedAt ?? Date.now(), lastRun: undefined };
  if (event.type !== "result" && event.type !== "error") return next;
  next = { ...next, lastRun: summarizeRun(next, event), runStartedAt: undefined };
  // A finished run leaves no tool spinning: calls without a result are settled with the run.
  const failed = next.status === "error";
  if (!next.transcript.some(item => item.tool?.status === "running")) return next;
  return {
    ...next,
    transcript: next.transcript.map(item => item.tool?.status === "running"
      ? { ...item, tool: { ...item.tool, status: failed ? "error" : "done", endedAt: item.tool.endedAt ?? Date.now() } }
      : item)
  };
}

function summarizeRun(state: RunState, event: AgentEvent): RunState["lastRun"] {
  let tools = 0;
  for (let i = state.transcript.length - 1; i >= 0; i--) {
    const item = state.transcript[i];
    if (item.tone === "user") break;
    if (item.tool) tools++;
  }
  const reported = event.type === "result" ? event.durationMs : undefined;
  const measured = state.runStartedAt ? Date.now() - state.runStartedAt : 0;
  const usage = event.type === "result" ? (event.contextUsage ?? state.contextUsage) : state.contextUsage;
  // Tokens are this turn's actual consumption (turnTokens, computed upstream from the engine's
  // raw usage), never context occupancy: undefined means unknown, not zero or a stand-in value.
  // A non-result event (e.g. an error ending the run) falls back to whatever this *same* run's
  // lastRun already reported — lastRun is cleared at the start of every run (see taskRunner.ts),
  // so this can only be an earlier segment of the run now failing, never a stale, unrelated one.
  const tokens = event.type === "result" && typeof event.turnTokens === "number" && Number.isFinite(event.turnTokens) && event.turnTokens >= 0
    ? event.turnTokens
    : state.lastRun?.tokens;
  const contextPct = usage?.totalTokens && usage.maxTokens && usage.maxTokens > 0
    ? Math.round((usage.totalTokens / usage.maxTokens) * 1000) / 10
    : undefined;
  return {
    ...(event.type === "result" && typeof event.turnCostUsd === "number" && Number.isFinite(event.turnCostUsd) && event.turnCostUsd >= 0 && { costUsd: event.turnCostUsd }),
    durationMs: reported ?? measured,
    tools,
    files: state.changedFiles.length,
    failed: state.status === "error",
    finishedAt: Date.now(),
    ...(tokens !== undefined ? { tokens, tokensBasis: "turn" as const } : {}),
    ...(contextPct !== undefined ? { contextPct } : {})
  };
}

function reduceAgentEvent(state: RunState, event: AgentEvent): RunState {
  const previous = state.events.length ? state[liveSummary] ?? summarizeEvents(state.events) : summarizeEvents([]);
  const summary = accumulate(previous, event);
  const nextState = {
    ...state,
    [liveSummary]: summary,
    events: [...state.events.slice(1 - RECENT_EVENT_LIMIT), event]
  };
  switch (event.type) {
    case "session_start":
      return { ...nextState, sessionId: event.sessionId, status: "running", error: undefined };
    case "text_delta":
      return appendTextDelta(nextState, event.text, !!event.parentToolUseId);
    case "tool_start": {
      const nextWithTool = startToolCall(nextState, event);
      const toolName = event.name ?? "";
      if (toolName.startsWith("mcp__")) {
        const serverName = toolName.slice("mcp__".length).split("__")[0];
        if (serverName) {
          const activity = { ...(nextWithTool.mcpActivity ?? {}) };
          activity[serverName] = (activity[serverName] ?? 0) + 1;
          return { ...nextWithTool, mcpActivity: activity };
        }
      }
      return nextWithTool;
    }
    case "tool_delta": {
      if (!shouldRenderToolDelta(event.delta)) return nextState;
      const text = messageFromJsonValue(event.delta, JSON.stringify(event.delta));
      return updateToolCall(nextState, event.toolUseId, call => withOutput(call, (call.output ? call.output + "\n" : "") + text))
        ?? appendMessage(nextState, text, "tool");
    }
    case "tool_stop": {
      const text = event.content === undefined ? "" : messageFromJsonValue(event.content, JSON.stringify(event.content));
      const finished = updateToolCall(nextState, event.toolUseId, call => ({
        ...withOutput(call, text || call.output || ""),
        status: event.isError ? "error" : "done",
        endedAt: Date.now()
      }));
      if (finished) return finished;
      return text ? appendOrphanToolResult(nextState, event.toolUseId, text, !!event.isError) : nextState;
    }
    case "approval_request": {
      const changedFiles = changedFilesFromValue(event.input).length > 0 ? changedFilesFromValue(event.input) : state.changedFiles;
      const withMessage = appendApprovalMessage(nextState, event);
      if (nextState.pendingApprovalId) {
        return {
          ...withMessage,
          changedFiles,
          approvalQueue: [...(nextState.approvalQueue ?? []), pendingApprovalFromEvent(event)]
        };
      }
      return {
        ...withMessage,
        changedFiles,
        approval: "pending",
        approvalActionPending: false,
        approvalActionError: undefined,
        pendingApprovalId: event.approvalId,
        pendingApprovalMessage: event.message ?? messageFromJsonValue(event.input, `${event.toolName} 需要审批`),
        pendingApprovalToolName: event.toolName,
        pendingApprovalInput: event.input,
        pendingApprovalDetails: pendingApprovalDetailsFrom(event.details)
      };
    }
    case "result": {
      // A silent synthetic result (a group run's aggregated usage) only carries turnTokens
      // through to summarizeRun below; it must change nothing else — no transcript message,
      // no status flip, no changedFiles override.
      if (event.silent) return nextState;
      const resultChangedFiles = changedFilesFromValue(event.usage);
      const resultRecord = event as unknown as Record<string, unknown>;
      const subtype = stringField(resultRecord, "subtype") ?? "";
      const resultText = stringField(resultRecord, "result");
      if (subtype.startsWith("error")) {
        const fallbackErrorText = subtype || "运行失败";
        const errorText = resultText ?? stringArrayField(resultRecord, "errors")?.join("\n") ?? fallbackErrorText;
        return {
          ...expireApprovals(appendMessage(nextState, formatErrorWithSummary(errorText, summary), "error")),
          events: nextState.events,
          changedFiles: resultChangedFiles.length > 0 ? resultChangedFiles : state.changedFiles,
          approval: "pending",
          approvalActionPending: false,
          approvalActionError: undefined,
          status: "error",
          error: errorText
        };
      }
      return {
        ...expireApprovals(appendResult(nextState, resultText)),
        ...(event.contextUsage ? {contextUsage:event.contextUsage} : {}),
        changedFiles: resultChangedFiles.length > 0 ? resultChangedFiles : state.changedFiles,
        approval: "pending",
        approvalActionPending: false,
        approvalActionError: undefined,
        status: "complete",
        error: undefined
      };
    }
    case "error": {
      return {
        ...expireApprovals(appendMessage(nextState, formatErrorWithSummary(event.message, summary), "error")),
        approvalActionPending: false,
        approvalActionError: undefined,
        status: "error",
        error: event.message
      };
    }
    case "sdk_message":
      if (event.messageType === "skills_warning") {
        const message = (event.payload as { message?: unknown } | undefined)?.message;
        return typeof message === "string" ? appendMessage(nextState, message, "subtle") : nextState;
      }
      if (event.messageType === "compaction") return appendMessage(nextState, compactionNotice(event.payload), "subtle");
      return updateActivity(nextState,event);
  }
}

function compactionNotice(payload: unknown): string {
  const { trigger, preTokens } = (payload ?? {}) as { trigger?: unknown; preTokens?: unknown };
  const size = typeof preTokens === "number" && preTokens > 0 ? `（压缩前约 ${Math.max(1, Math.round(preTokens / 1000))}k token）` : "";
  return (trigger === "auto" ? "上下文快满了，较早的内容已自动压缩成摘要" : "较早的内容已压缩成摘要") + size + "，细节可能不完整。";
}

const APPROVAL_SUMMARY_LIMIT = 200;

function summarizeApprovalInput(toolName: string, input: unknown): string {
  const label = toolInputLabel(toolName, input) ?? (input === undefined ? toolName : JSON.stringify(input));
  const redacted = redactSecrets(label);
  return redacted.length > APPROVAL_SUMMARY_LIMIT ? `${redacted.slice(0, APPROVAL_SUMMARY_LIMIT)}…` : redacted;
}

function pendingApprovalDetailsFrom(details: unknown): RunState["pendingApprovalDetails"] {
  if (!details || typeof details !== "object" || Array.isArray(details)) return undefined;
  const record = details as Record<string, unknown>;
  const picked = {
    description: stringField(record, "description"),
    decisionReason: stringField(record, "decisionReason"),
    blockedPath: stringField(record, "blockedPath")
  };
  return picked.description || picked.decisionReason || picked.blockedPath ? picked : undefined;
}

function pendingApprovalFromEvent(event: Extract<AgentEvent, { type: "approval_request" }>): PendingApproval {
  return {
    id: event.approvalId,
    toolName: event.toolName,
    message: event.message ?? messageFromJsonValue(event.input, `${event.toolName} 需要审批`),
    input: event.input,
    ...pendingApprovalDetailsFrom(event.details)
  };
}

/** Appends the approval's record straight to the transcript, bypassing appendMessage's same-turn de-dup. */
function appendApprovalMessage(state: RunState, event: Extract<AgentEvent, { type: "approval_request" }>): RunState {
  const text = redactSecrets(event.message ?? messageFromJsonValue(event.input, `${event.toolName} 需要审批`));
  const item: TranscriptItem = {
    ...createMessage(text, undefined, "subtle"),
    approval: {
      id: event.approvalId,
      toolName: event.toolName,
      summary: summarizeApprovalInput(event.toolName, event.input),
      decision: "pending"
    }
  };
  return { ...state, transcript: [...state.transcript, item] };
}

function withApprovalDecision(state: RunState, id: string, decision: ApprovalDecision): RunState {
  return {
    ...state,
    transcript: state.transcript.map(item => item.approval?.id === id && item.approval.decision === "pending"
      ? { ...item, approval: { ...item.approval, decision } }
      : item)
  };
}

/** Records the user's decision for a pending approval and promotes the next queued one, if any. */
export function resolveApproval(state: RunState, id: string, decision: "allowed" | "denied"): RunState {
  const next = withApprovalDecision(state, id, decision);
  if (next.pendingApprovalId !== id) return next;
  const [promoted, ...rest] = next.approvalQueue ?? [];
  if (!promoted) {
    return {
      ...next,
      pendingApprovalId: undefined,
      pendingApprovalMessage: undefined,
      pendingApprovalToolName: undefined,
      pendingApprovalInput: undefined,
      pendingApprovalDetails: undefined,
      approvalQueue: []
    };
  }
  return {
    ...next,
    pendingApprovalId: promoted.id,
    pendingApprovalMessage: promoted.message,
    pendingApprovalToolName: promoted.toolName,
    pendingApprovalInput: promoted.input,
    pendingApprovalDetails: pendingApprovalDetailsFrom(promoted),
    approvalQueue: rest
  };
}

/** Marks every still-pending approval record as expired and clears the current and queued approvals. */
export function expireApprovals(state: RunState): RunState {
  return {
    ...state,
    transcript: state.transcript.map(item => item.approval?.decision === "pending"
      ? { ...item, approval: { ...item.approval, decision: "expired" } }
      : item),
    pendingApprovalId: undefined,
    pendingApprovalMessage: undefined,
    pendingApprovalToolName: undefined,
    pendingApprovalInput: undefined,
    pendingApprovalDetails: undefined,
    approvalQueue: undefined
  };
}

function appendResult(state: RunState, text?: string): RunState {
  if (!text) return appendMessage(state, "运行完成。", "subtle");
  // Compare only the latest assistant response in this turn. Tool output may follow it.
  for (let index = state.transcript.length - 1; index >= 0; index--) {
    const message = state.transcript[index];
    if (message.tone === "user") break;
    if (message.subagent || (message.tone && message.tone !== "normal")) continue;
    if (message.text.trim() === text.trim()) return state;
    break;
  }
  return appendMessage(state, text);
}

function hasMessageWithText(state: RunState, text: string): boolean {
  const normalized = normalizeMessageText(text);
  // Only the current turn: an identical failure on a later retry must still be shown.
  for (let index = state.transcript.length - 1; index >= 0; index--) {
    const message = state.transcript[index]!;
    if (message.tone === "user") break;
    if (normalizeMessageText(message.text) === normalized) return true;
  }
  return false;
}

function normalizeMessageText(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

function shouldRenderMessage(text: string, tone: TranscriptItem["tone"]): boolean {
  return tone !== "error" || !isSidecarCommandEcho(text);
}

function isSidecarCommandEcho(text: string): boolean {
  const normalized = text.trim();
  return /^\$?\s*(pnpm|tsx|node)\b/.test(normalized) && normalized.includes("src/index.ts") && normalized.includes("{\"prompt\"");
}

export function toolInputLabel(toolName: string, input: unknown): string | undefined {
  if (isWebSearch(toolName) || /^webfetch$/i.test(toolName)) return webTarget(toolName, input)?.text;
  if (typeof input === "string") return input;
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;

  const record = input as Record<string, unknown>;
  const skill = toolName === "Skill" ? stringField(record, "skill") : undefined;
  if (skill) return skill;
  const path = stringField(record, "file_path") ?? stringField(record, "path");
  if (path) return path;

  const command = stringField(record, "command");
  if (command) return command;

  const pattern = stringField(record, "pattern");
  if (pattern) return pattern;

  return toolName === "Read" ? undefined : JSON.stringify(input);
}

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function stringArrayField(record: Record<string, unknown>, key: string): string[] | undefined {
  const value = record[key];
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : undefined;
}

function toolStartMessage(event: Extract<AgentEvent, { type: "tool_start" }>): string {
  const label = toolInputLabel(event.name, event.input);
  return label ? `${event.name}: ${label}` : event.name;
}

/** Stored tool output is capped; the full text lives in the run's event log. */
export const TOOL_OUTPUT_LIMIT = 8000;

function withOutput(call: ToolCall, output: string): ToolCall {
  if (!output) return { ...call, output: undefined, outputTruncated: undefined };
  const truncated = output.length > TOOL_OUTPUT_LIMIT;
  return { ...call, output: truncated ? output.slice(0, TOOL_OUTPUT_LIMIT) : output, outputTruncated: truncated || undefined };
}

function startToolCall(state: RunState, event: Extract<AgentEvent, { type: "tool_start" }>): RunState {
  for (let i=state.transcript.length-1; event.toolUseId && i>=0; i--) {
    const row=state.transcript[i]!;
    if (row.tone==="user") break;
    if (row.tool?.id===event.toolUseId) return state;
  }
  const text = toolStartMessage(event);
  const lines = editLineCounts(event.name, event.input);
  const tool: ToolCall = {
    scope:event.scope, worker:event.worker,
    id: event.toolUseId,
    name: event.name,
    target: toolInputLabel(event.name, event.input),
    status: "running",
    startedAt: Date.now(),
    ...lines
  };
  return { ...state, transcript: [...state.transcript, { ...createMessage(text), tone: "tool", tool }] };
}

/** Applies `update` to the tool row for `toolUseId`; undefined when no such row exists. */
function updateToolCall(state: RunState, toolUseId: string | undefined, update: (call: ToolCall) => ToolCall): RunState | undefined {
  if (!toolUseId) return undefined;
  for (let index = state.transcript.length - 1; index >= 0; index--) {
    const item = state.transcript[index];
    if (item.tone === "user") break;
    if (item.tool?.id !== toolUseId) continue;
    const transcript = state.transcript.slice();
    transcript[index] = { ...item, tool: update(item.tool) };
    return { ...state, transcript };
  }
  return undefined;
}

/** A result with no matching start (e.g. Codex file changes) still becomes one finished action. */
function appendOrphanToolResult(state: RunState, toolUseId: string | undefined, text: string, isError: boolean): RunState {
  const labelled = /^([A-Za-z][\w-]{0,40}):\s*(.+)$/s.exec(text.trim());
  if (!toolUseId || !labelled || labelled[2].includes("\n")) return appendMessage(state, text, "tool");
  const now = Date.now();
  const tool: ToolCall = { id: toolUseId, name: labelled[1], target: labelled[2], status: isError ? "error" : "done", startedAt: now, endedAt: now };
  return { ...state, transcript: [...state.transcript, { ...createMessage(text), tone: "tool", tool }] };
}

function countLines(value: unknown): number {
  return typeof value === "string" && value.length > 0 ? value.split("\n").length : 0;
}

function editLineCounts(toolName: string, input: unknown): Pick<ToolCall, "plus" | "minus"> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const record = input as Record<string, unknown>;
  if (toolName === "Write") return { plus: countLines(record.content), minus: 0 };
  if (toolName === "Edit") return { plus: countLines(record.new_string), minus: countLines(record.old_string) };
  if (toolName === "MultiEdit" && Array.isArray(record.edits)) {
    return record.edits.reduce<{ plus: number; minus: number }>((sum, edit) => {
      const item = edit && typeof edit === "object" ? edit as Record<string, unknown> : {};
      return { plus: sum.plus + countLines(item.new_string), minus: sum.minus + countLines(item.old_string) };
    }, { plus: 0, minus: 0 });
  }
  return {};
}

function shouldRenderToolDelta(delta: unknown): boolean {
  if (typeof delta === "string") return !isPartialJsonText(delta);
  if (!delta || typeof delta !== "object" || Array.isArray(delta)) return true;
  return !("partialJson" in delta);
}

function isPartialJsonText(text: string): boolean {
  return /^\s*{\s*"partialJson"\s*:/.test(text);
}

const FILE_EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

export const RECENT_EVENT_LIMIT = 500;

export function eventCategory(raw: unknown): keyof EventStats {
  if (!raw || typeof raw !== "object") return "total";
  const event = raw as { type?: unknown; subtype?: unknown };
  if (event.type === "tool_start") return "tools";
  if (event.type === "approval_request") return "approvals";
  if (event.type === "error" || (event.type === "result" &&
    typeof event.subtype === "string" && event.subtype.startsWith("error"))) return "errors";
  return "total";
}

function accumulate(previous: LiveEventSummary, raw: unknown): LiveEventSummary {
  const category = eventCategory(raw);
  const stats = { ...previous.stats, total: previous.stats.total + 1 };
  if (category !== "total") stats[category]++;
  const next = { ...previous, stats };
  if (category !== "tools") return next;
  const { name, input } = raw as { name?: unknown; input?: unknown };
  if (typeof name !== "string" || !name) return next;
  const count = Object.hasOwn(previous.toolBreakdown, name) ? previous.toolBreakdown[name] : 0;
  next.toolCount++;
  next.toolBreakdown = { ...previous.toolBreakdown, [name]: count + 1 };
  const path = FILE_EDIT_TOOLS.has(name) ? extractFilePath(input) : undefined;
  if (path && !previous.editedFiles.includes(path)) next.editedFiles = [...previous.editedFiles, path];
  return next;
}

export function summarizeEvents(events: unknown[]): LiveEventSummary {
  return events.reduce<LiveEventSummary>(accumulate, {
    stats: { total: 0, tools: 0, approvals: 0, errors: 0 },
    toolCount: 0, editedFiles: [], toolBreakdown: {}
  });
}

function extractFilePath(input: unknown): string | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const record = input as Record<string, unknown>;
  return stringField(record, "file_path") ?? stringField(record, "path") ?? stringField(record, "notebook_path");
}

function formatErrorWithSummary(errorText: string, summary: LiveEventSummary): string {
  if (summary.toolCount === 0) {
    return errorText;
  }

  const lines: string[] = [errorText, "", "—— 运行中断时的进度 ——"];

  lines.push(`已执行 ${summary.toolCount} 次工具调用`);

  const breakdownParts = Object.entries(summary.toolBreakdown)
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => `${name}×${count}`);
  if (breakdownParts.length > 0) {
    lines.push(`工具分布: ${breakdownParts.join("、")}`);
  }

  if (summary.editedFiles.length > 0) {
    lines.push(`涉及文件 (${summary.editedFiles.length}):`);
    for (const file of [...summary.editedFiles].sort()) {
      lines.push(`  • ${file}`);
    }
    lines.push("你可以检查以上文件的当前状态，然后继续从上次中断的地方开始。");
  } else {
    lines.push("尚未修改任何文件。");
  }

  return lines.join("\n");
}

export function splitPromptContext(prompt: string): { text: string; references: string[] } {
  const references: string[] = [];
  const textLines: string[] = [];

  for (const line of prompt.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("请参考：")) {
      const reference = trimmed.slice("请参考：".length).trim();
      if (reference) references.push(reference);
    } else {
      textLines.push(line);
    }
  }

  return {
    text: textLines.join("\n").trim(),
    references
  };
}

export function promptWithContext(text: string, references: string[]): string {
  const contextLines = references.map((reference) => `请参考：${reference}`);
  return [...contextLines, text].filter((part) => part.trim().length > 0).join("\n");
}
