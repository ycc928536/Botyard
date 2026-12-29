import type { JsonValue } from "@app/protocol";
import type { AgentEvent } from "./agentClient";

/**
 * Accumulates what a single agy turn needs across several `session/update` notifications:
 * the open thought block (flushed as one `reasoning` message once anything else happens),
 * which tool ids have already been started/stopped (each fires once), and the last usage
 * snapshot (folded into the turn's final `result`).
 */
export type AgyUpdateState = {
  reasoning: string;
  startedTools: Set<string>;
  stoppedTools: Set<string>;
  lastUsage?: { used: number; size: number };
};

export function createAgyUpdateState(): AgyUpdateState {
  return { reasoning: "", startedTools: new Set(), stoppedTools: new Set() };
}

function textOf(content: unknown): string {
  if (!content || typeof content !== "object") return "";
  const text = (content as Record<string, unknown>).text;
  return typeof text === "string" ? text : "";
}

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function firstLocationPath(locations: unknown): string | undefined {
  if (!Array.isArray(locations)) return undefined;
  for (const location of locations) {
    const path = asRecord(location)?.path;
    if (typeof path === "string" && path) return path;
  }
  return undefined;
}

function flushReasoning(state: AgyUpdateState): AgentEvent[] {
  if (!state.reasoning) return [];
  const payload = state.reasoning;
  state.reasoning = "";
  return [{ type: "sdk_message", messageType: "reasoning", payload }];
}

/** Maps a `tool_call`-shaped record's `kind` + `rawInput` to the name/input the transcript UI reads. */
export function agyToolCallNameAndInput(toolCall: unknown): { name: string; input: JsonValue } {
  const record = asRecord(toolCall) ?? {};
  const kind = typeof record.kind === "string" ? record.kind : undefined;
  const rawInput = asRecord(record.rawInput) ?? {};
  const title = typeof record.title === "string" ? record.title : undefined;
  const name = typeof record.name === "string" ? record.name : undefined;
  const locationPath = firstLocationPath(record.locations);

  switch (kind) {
    case "execute":
      return { name: "Bash", input: { command: stringField(rawInput, "CommandLine") ?? title ?? "" } };
    case "edit": {
      const filePath = stringField(rawInput, "Path") ?? locationPath ?? "";
      if (rawInput.Overwrite === true) {
        return { name: "Write", input: { file_path: filePath, content: stringField(rawInput, "Content") ?? "" } };
      }
      const old = rawInput.Target;
      const content = typeof rawInput.Replacement === "string" ? rawInput.Replacement : stringField(rawInput, "Content");
      return { name: "Edit", input: { file_path: filePath, ...(typeof old === "string" ? { old_string: old } : {}), ...(content !== undefined ? { new_string: content } : {}) } };
    }
    case "read":
      return { name: "Read", input: { file_path: stringField(rawInput, "Path") ?? locationPath ?? "" } };
    case "search":
      return { name: "Grep", input: rawInput as JsonValue };
    case "fetch":
      return { name: "WebFetch", input: rawInput as JsonValue };
    default:
      return { name: name ?? title ?? "Tool", input: rawInput as JsonValue };
  }
}

function toolStartEventFromCall(update: Record<string, unknown>): AgentEvent {
  const toolUseId = String(update.toolCallId ?? "");
  const { name, input } = agyToolCallNameAndInput(update);
  return { type: "tool_start", toolUseId, name, input };
}

function toolStopContent(update: Record<string, unknown>): JsonValue {
  const rawOutput = update.rawOutput;
  if (typeof rawOutput === "string" && rawOutput) return rawOutput;
  const items = Array.isArray(update.content) ? update.content : [];
  for (const item of items) {
    const record = asRecord(item);
    if (!record) continue;
    const text = textOf(record.content) || textOf(record);
    if (text) return text;
    if (record.type === "diff" && typeof record.newText === "string") return record.newText;
  }
  return typeof update.title === "string" ? update.title : "";
}

/**
 * Maps one `session/update` notification's `update` payload to zero or more agent events.
 * Call once per notification, threading the same `state` through a whole turn.
 */
export function agyEventsFromUpdate(state: AgyUpdateState, update: unknown): AgentEvent[] {
  const record = asRecord(update);
  if (!record) return [];
  const kind = record.sessionUpdate;

  const events = kind === "agent_thought_chunk" ? [] : flushReasoning(state);

  switch (kind) {
    case "agent_thought_chunk": {
      const text = textOf(record.content);
      if (text) state.reasoning += text;
      return events;
    }
    case "agent_message_chunk": {
      const text = textOf(record.content);
      if (text) events.push({ type: "text_delta", text });
      return events;
    }
    case "tool_call": {
      const toolCallId = String(record.toolCallId ?? "");
      if (toolCallId && !state.startedTools.has(toolCallId)) {
        state.startedTools.add(toolCallId);
        events.push(toolStartEventFromCall(record));
      }
      return events;
    }
    case "tool_call_update": {
      const toolCallId = String(record.toolCallId ?? "");
      if (!toolCallId) return events;
      if (!state.startedTools.has(toolCallId)) {
        state.startedTools.add(toolCallId);
        events.push(toolStartEventFromCall(record));
      }
      const status = record.status;
      if ((status === "completed" || status === "failed") && !state.stoppedTools.has(toolCallId)) {
        state.stoppedTools.add(toolCallId);
        const exitCode = asRecord(record.rawOutput)?.exit_code ?? record.exit_code;
        const failed = status === "failed" || (typeof exitCode === "number" && exitCode !== 0);
        events.push({
          type: "tool_stop",
          toolUseId: toolCallId,
          content: toolStopContent(record),
          ...(failed ? { isError: true } : {})
        });
      }
      return events;
    }
    case "usage_update": {
      const used = record.used;
      const size = record.size;
      if (typeof used === "number" && typeof size === "number") state.lastUsage = { used, size };
      return events;
    }
    default:
      return events;
  }
}

const STOP_REASON_ERRORS: Record<string, string> = {
  max_tokens: "达到了模型单次回复的最大输出长度限制。",
  max_turn_requests: "达到了单轮工具调用次数的上限。",
  refusal: "模型拒绝回答此请求。"
};

/**
 * Maps `session/prompt`'s final `stopReason` (plus its `usage` and the active model id) to the
 * turn's closing events. Call once at the end of a turn, after the last `agyEventsFromUpdate`.
 */
export function agyEventsFromResult(state: AgyUpdateState, stopReason: unknown, usage: JsonValue | undefined, modelId: string | undefined): AgentEvent[] {
  const events = flushReasoning(state);
  if (stopReason === "cancelled") return events;
  if (stopReason === "end_turn") {
    const contextUsage = state.lastUsage
      ? { totalTokens: state.lastUsage.used, maxTokens: state.lastUsage.size, model: modelId ?? "" }
      : undefined;
    events.push({ type: "result", subtype: "success", ...(usage !== undefined ? { usage } : {}), ...(contextUsage ? { contextUsage } : {}) });
    return events;
  }
  const message = typeof stopReason === "string" && STOP_REASON_ERRORS[stopReason]
    ? STOP_REASON_ERRORS[stopReason]
    : `Antigravity 返回了未知的结束原因：${String(stopReason)}`;
  events.push({ type: "error", message });
  return events;
}
