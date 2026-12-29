import type { JsonValue } from "@app/protocol";
import type { AgentEvent } from "./agentClient";

/**
 * Maps one line of `codex exec --json` output to the shared agent event contract.
 * Unknown or uninteresting lines map to nothing, so new CLI event types never break a run.
 */
export function codexEventsFromLine(line: string): AgentEvent[] {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return [];
  }
  if (!value || typeof value !== "object") return [];
  const event = value as Record<string, unknown>;
  switch (event.type) {
    case "thread.started":
      return typeof event.thread_id === "string"
        ? [{ type: "session_start", sessionId: event.thread_id }]
        : [];
    case "item.started":
    case "item.updated":
    case "item.completed":
      return itemEvents(event.item, String(event.type));
    case "turn.completed": {
      const usage = event.usage;
      return [{ type: "result", subtype: "success", ...(usage && typeof usage === "object" && !Array.isArray(usage) ? { usage: usage as JsonValue } : {}) }];
    }
    case "turn.failed":
      return [{ type: "error", message: failureMessage(event.error) }];
    case "error":
      return [{ type: "error", message: failureMessage(event) }];
    default:
      return [];
  }
}

function failureMessage(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const message = (value as Record<string, unknown>).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return "Codex 运行失败。";
}

function itemEvents(value: unknown, phase: string): AgentEvent[] {
  if (!value || typeof value !== "object") return [];
  const item = value as Record<string, unknown>;
  const id = typeof item.id === "string" ? item.id : "codex-item";
  switch (item.item_type ?? item.type) {
    case "assistant_message":
    case "agent_message": {
      // Only the terminal form carries the full text; earlier phases would duplicate it.
      const text = typeof item.text === "string" ? item.text : undefined;
      return phase === "item.completed" && text ? [{ type: "text_delta", text }] : [];
    }
    case "todo_list": {
      if (!Array.isArray(item.items)) return [];
      const items = item.items.map(raw => {
        const row = raw as {text?:unknown;completed?:unknown};
        return {text:typeof row?.text === "string" ? row.text : "",completed:row?.completed === true};
      });
      return [{type:"sdk_message",messageType:"codex_plan",payload:{items}}];
    }
    case "command_execution": {
      const command = typeof item.command === "string" ? item.command : "";
      if (phase === "item.started") {
        return [{ type: "tool_start", name: "Bash", toolUseId: id, input: { command } }];
      }
      if (phase !== "item.completed") return [];
      const output = typeof item.aggregated_output === "string" ? item.aggregated_output : "";
      return [{ type: "tool_stop", toolUseId: id, content: output || command,
        ...(item.status === "failed" ? { isError: true } : {}) }];
    }
    case "file_change": {
      if (phase !== "item.completed") return [];
      const changes = Array.isArray(item.changes) ? item.changes : [];
      const paths = changes.flatMap(change => {
        const path = change && typeof change === "object" ? (change as Record<string, unknown>).path : undefined;
        return typeof path === "string" ? [path] : [];
      });
      return [{ type: "tool_stop", toolUseId: id, content: paths.length ? "Edit: " + paths.join("、") : "Edit" }];
    }
    case "reasoning": {
      const text = typeof item.text === "string" ? item.text : "";
      return phase === "item.completed" && text ? [{ type: "sdk_message", messageType: "reasoning", payload: text }] : [];
    }
    default:
      return [];
  }
}
