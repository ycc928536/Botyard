import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  appendAuditRecord,
  auditRecordFromAgentEvent,
  loadAuditRecords,
  redactAuditPayload
} from "./auditStore";

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock
}));

describe("audit store", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("creates bounded redacted audit records from agent events", () => {
    const record = auditRecordFromAgentEvent({
      runId: "run-1",
      threadId: "thread-1",
      event: {
        type: "approval_request",
        approvalId: "approval-1",
        toolName: "Bash",
        input: {
          command: "echo $ANTHROPIC_API_KEY",
          env: {
            ANTHROPIC_API_KEY: "sk-ant-secret",
            ROOT: "/Users/matrixy/project"
          }
        }
      }
    });

    expect(record).toMatchObject({
      runId: "run-1",
      threadId: "thread-1",
      eventType: "approval_request"
    });
    expect(JSON.stringify(record.payload)).toContain("[redacted]");
    expect(JSON.stringify(record.payload)).toContain("/Users/matrixy/project");
    expect(JSON.stringify(record.payload)).not.toContain("sk-ant-secret");
  });

  it("stores and loads audit records through Tauri commands", async () => {
    const record = {
      id: "audit-1",
      runId: "run-1",
      threadId: "thread-1",
      eventType: "tool_start",
      createdAt: 123,
      payload: { type: "tool_start", name: "Edit" }
    };
    invokeMock.mockResolvedValueOnce(undefined);
    invokeMock.mockResolvedValueOnce([record]);

    await appendAuditRecord(record);
    const records = await loadAuditRecords({ threadId: "thread-1", limit: 100 });

    expect(invokeMock).toHaveBeenNthCalledWith(1, "append_audit_record", { record });
    expect(invokeMock).toHaveBeenNthCalledWith(2, "load_audit_records", { threadId: "thread-1", runId: undefined, limit: 100 });
    expect(records).toEqual([record]);
  });

  it("redacts nested secret-looking values without removing safe fields", () => {
    const redacted = redactAuditPayload({
      message: "safe",
      token: "plain-token",
      nested: {
        apiKey: "sk-secret-value",
        command: "curl -H 'Authorization: Bearer secret-value'"
      }
    });

    expect(JSON.stringify(redacted)).toContain("safe");
    expect(JSON.stringify(redacted)).toContain("[redacted]");
    expect(JSON.stringify(redacted)).not.toContain("sk-secret-value");
    expect(JSON.stringify(redacted)).not.toContain("secret-value");
  });
});
