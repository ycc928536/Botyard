import type { AgentEvent } from "../services/agentClient";
import type { RunState, TranscriptItem } from "../types/app";
import { changedFilesFromValue, messageFromJsonValue } from "../services/agentClient";

export function createMessage(text: string, id?: string, tone?: TranscriptItem["tone"]): TranscriptItem {
  return {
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

export function appendTextDelta(state: RunState, text: string): RunState {
  const lastMessage = state.transcript.at(-1);
  if (!lastMessage || (lastMessage.tone && lastMessage.tone !== "normal")) {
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
  const nextState = {
    ...state,
    events: [...state.events, event]
  };
  switch (event.type) {
    case "session_start":
      return { ...nextState, sessionId: event.sessionId, status: "running", error: undefined };
    case "text_delta":
      return appendTextDelta(nextState, event.text);
    case "tool_start": {
      const nextWithTool = appendMessage(nextState, toolStartMessage(event), "tool");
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
    case "tool_delta":
      if (!shouldRenderToolDelta(event.delta)) return nextState;
      return appendMessage(nextState, messageFromJsonValue(event.delta, JSON.stringify(event.delta)), "tool");
    case "tool_stop":
      return event.content ? appendMessage(nextState, messageFromJsonValue(event.content, JSON.stringify(event.content)), "tool") : nextState;
    case "approval_request":
      return {
        ...appendMessage(nextState, event.message ?? messageFromJsonValue(event.input, `${event.toolName} 需要审批`), "subtle"),
        changedFiles: changedFilesFromValue(event.input).length > 0 ? changedFilesFromValue(event.input) : state.changedFiles,
        approval: "pending",
        approvalActionPending: false,
        approvalActionError: undefined,
        pendingApprovalId: event.approvalId,
        pendingApprovalMessage: event.message ?? messageFromJsonValue(event.input, `${event.toolName} 需要审批`),
        pendingApprovalToolName: event.toolName
      };
    case "result":
      const resultChangedFiles = changedFilesFromValue(event.usage);
      if (event.subtype.startsWith("error")) {
        const summary = buildRunSummary(nextState.events);
        const errorText = event.result ?? event.errors?.join("\n") ?? event.subtype;
        return {
          ...appendMessage(nextState, formatErrorWithSummary(errorText, summary), "error"),
          events: nextState.events,
          changedFiles: resultChangedFiles.length > 0 ? resultChangedFiles : state.changedFiles,
          approval: "pending",
          approvalActionPending: false,
          approvalActionError: undefined,
          status: "error",
          error: errorText,
          pendingApprovalId: undefined,
          pendingApprovalMessage: undefined,
          pendingApprovalToolName: undefined
        };
      }
      return {
        ...appendMessage(nextState, event.result ?? "运行完成。", "subtle"),
        changedFiles: resultChangedFiles.length > 0 ? resultChangedFiles : state.changedFiles,
        approval: "pending",
        approvalActionPending: false,
        approvalActionError: undefined,
        status: "complete",
        error: undefined,
        pendingApprovalId: undefined,
        pendingApprovalMessage: undefined,
        pendingApprovalToolName: undefined
      };
    case "error":
      const errorSummary = buildRunSummary(nextState.events);
      return {
        ...appendMessage(nextState, formatErrorWithSummary(event.message, errorSummary), "error"),
        approvalActionPending: false,
        approvalActionError: undefined,
        status: "error",
        error: event.message,
        pendingApprovalId: undefined,
        pendingApprovalMessage: undefined,
        pendingApprovalToolName: undefined
      };
    case "sdk_message":
      return nextState;
  }
}

function hasMessageWithText(state: RunState, text: string): boolean {
  const normalized = normalizeMessageText(text);
  return state.transcript.some((message) => normalizeMessageText(message.text) === normalized);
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

function toolInputLabel(toolName: string, input: unknown): string | undefined {
  if (typeof input === "string") return input;
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;

  const record = input as Record<string, unknown>;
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

function toolStartMessage(event: Extract<AgentEvent, { type: "tool_start" }>): string {
  const label = toolInputLabel(event.name, event.input);
  return label ? `${event.name}: ${label}` : event.name;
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

interface RunSummary {
  toolCount: number;
  editedFiles: string[];
  toolBreakdown: Record<string, number>;
}

function buildRunSummary(events: unknown[]): RunSummary {
  const toolBreakdown: Record<string, number> = {};
  const editedFiles = new Set<string>();
  let toolCount = 0;

  for (const raw of events) {
    if (!raw || typeof raw !== "object") continue;
    const event = raw as { type?: string; name?: string; input?: unknown };
    if (event.type !== "tool_start" || !event.name) continue;
    toolCount++;
    toolBreakdown[event.name] = (toolBreakdown[event.name] ?? 0) + 1;

    if (FILE_EDIT_TOOLS.has(event.name)) {
      const path = extractFilePath(event.input);
      if (path) editedFiles.add(path);
    }
  }

  return {
    toolCount,
    editedFiles: [...editedFiles].sort(),
    toolBreakdown
  };
}

function extractFilePath(input: unknown): string | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const record = input as Record<string, unknown>;
  return stringField(record, "file_path") ?? stringField(record, "path") ?? stringField(record, "notebook_path");
}

function formatErrorWithSummary(errorText: string, summary: RunSummary): string {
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
    for (const file of summary.editedFiles) {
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
