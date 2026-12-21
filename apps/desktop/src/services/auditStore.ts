import { invoke } from "@tauri-apps/api/core";
import type { JsonValue } from "@app/protocol";
import type { AgentEvent } from "./agentClient";
import { isSecretKeyName, isSecretValue } from "../utils/redaction";

const REDACTED_VALUE = "[redacted]";
const AUDIT_PAYLOAD_LIMIT = 20_000;

export type AuditRecord = {
  id: string;
  runId: string;
  threadId: string;
  eventType: string;
  createdAt: number;
  payload: JsonValue;
};

export function auditRecordFromAgentEvent({
  runId,
  threadId,
  event
}: {
  runId: string;
  threadId: string;
  event: AgentEvent;
}): AuditRecord {
  return {
    id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `audit-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    runId,
    threadId,
    eventType: auditEventType(event),
    createdAt: Date.now(),
    payload: redactAuditPayload(event)
  };
}

export async function appendAuditRecord(record: AuditRecord): Promise<void> {
  await invoke("append_audit_record", { record });
}

export async function loadAuditRecords({
  threadId,
  runId,
  limit = 200
}: {
  threadId?: string;
  runId?: string;
  limit?: number;
}): Promise<AuditRecord[]> {
  const records = await invoke<unknown[]>("load_audit_records", { threadId, runId, limit });
  return records.flatMap(normalizeAuditRecord);
}

export async function clearAuditRecords(before?: number): Promise<number> {
  return invoke<number>("clear_audit_records", { before });
}

export function isAuditableAgentEvent(event: AgentEvent): boolean {
  return event.type !== "text_delta" && event.type !== "tool_delta";
}

export function redactAuditPayload(value: unknown, keyHint = ""): JsonValue {
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") {
    return isSecretKeyName(keyHint) || isSecretValue(value) ? REDACTED_VALUE : value;
  }
  if (Array.isArray(value)) {
    return boundedJson(value.map((item) => redactAuditPayload(item, keyHint)));
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).map(([key, fieldValue]) => [
      key,
      redactAuditPayload(fieldValue, key)
    ]);
    return boundedJson(Object.fromEntries(entries));
  }
  return String(value);
}

function auditEventType(event: AgentEvent): string {
  return event.type === "sdk_message" && event.messageType ? `sdk_message:${event.messageType}` : event.type;
}

function normalizeAuditRecord(value: unknown): AuditRecord[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const record = value as Partial<AuditRecord>;
  if (
    typeof record.id !== "string" ||
    typeof record.runId !== "string" ||
    typeof record.threadId !== "string" ||
    typeof record.eventType !== "string" ||
    typeof record.createdAt !== "number"
  ) {
    return [];
  }
  return [{
    id: record.id,
    runId: record.runId,
    threadId: record.threadId,
    eventType: record.eventType,
    createdAt: record.createdAt,
    payload: redactAuditPayload(record.payload)
  }];
}

function boundedJson(value: JsonValue): JsonValue {
  const serialized = JSON.stringify(value);
  if (serialized.length <= AUDIT_PAYLOAD_LIMIT) return value;
  return {
    truncated: true,
    preview: serialized.slice(0, AUDIT_PAYLOAD_LIMIT)
  };
}
