import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { applyAgentEvent, RECENT_EVENT_LIMIT } from "../utils/transcript";
import { RunDetailsPanel } from "./RunDetailsPanel";
import type { RunState } from "../types/app";
import type { AuditRecord } from "../services/auditStore";

describe("RunDetailsPanel", () => {
  it("distinguishes full counts from available filtered events", async () => {
    const user = userEvent.setup();
    const state: RunState = {
      transcript: [], changedFiles: [], approval: "pending", expandedFiles: false, status: "running",
      events: [...Array(14).fill({ type: "error" }), ...Array(RECENT_EVENT_LIMIT).fill({ type: "text_delta" })]
    };
    const runState = applyAgentEvent(state, { type: "error", message: "latest" });
    render(<RunDetailsPanel runState={runState} modelLabel="Claude" title="History" onClose={vi.fn()} />);
    expect(screen.getByText(/仅保留最近/)).toHaveTextContent(String(RECENT_EVENT_LIMIT));
    await user.click(screen.getByRole("button", { name: /错误 *15/ }));
    expect(screen.getByText("15")).toBeInTheDocument();
    expect(screen.getByText("显示 1 / 1")).toBeInTheDocument();
    expect(screen.queryByText("显示更早事件")).not.toBeInTheDocument();
  });

  it("renders malformed persisted result events without crashing", () => {
    const runState: RunState = {
      transcript: [],
      events: [
        { type: "result" },
        { type: "result", subtype: 1 },
        { type: "unknown_event", message: "legacy payload" }
      ],
      changedFiles: [],
      approval: "pending",
      expandedFiles: false,
      status: "idle"
    };

    render(
      <RunDetailsPanel
        cwd="/Users/matrixy/project"
        modelLabel="Claude Sonnet"
        runState={runState}
        title="Malformed events"
        onClose={vi.fn()}
      />
    );

    const panel = screen.getByRole("complementary", { name: "运行详情" });
    expect(within(panel).getByText("Malformed events")).toBeInTheDocument();
    expect(within(panel).getByText("显示 3 / 3")).toBeInTheDocument();
    expect(within(panel).getAllByText("result")).toHaveLength(2);
    expect(within(panel).getAllByText("unknown")).toHaveLength(1);
  });

  it("finds errors beyond the latest twelve events and restores the timeline", async () => {
    const user = userEvent.setup();
    const runState: RunState = {
      transcript: [], changedFiles: [], approval: "pending", expandedFiles: false, status: "complete",
      events: [{ type: "result", subtype: "error_max_turns" }, ...Array(12).fill({ type: "text_delta" })]
    };
    render(<RunDetailsPanel runState={runState} modelLabel="Claude" title="History" onClose={vi.fn()} />);
    expect(screen.queryByText(/error_max_turns/)).toBeNull();
    await user.click(screen.getByText("错误"));
    expect(screen.getByText("result · error_max_turns")).toBeInTheDocument();
    expect(screen.queryByText("text_delta")).toBeNull();
    await user.click(screen.getByText("事件"));
    await user.click(screen.getByText("显示更早事件"));
    expect(screen.getByText("显示 13 / 13")).toBeInTheDocument();
  });

  it("filters and exports persisted audit records", async () => {
    const user = userEvent.setup();
    const runState: RunState = {
      transcript: [],
      events: [],
      changedFiles: [],
      approval: "pending",
      expandedFiles: false,
      status: "complete"
    };
    const writeTextMock = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    const auditRecords: AuditRecord[] = [
      {
        id: "audit-1",
        runId: "run-1",
        threadId: "thread-1",
        eventType: "tool_start",
        createdAt: 100,
        payload: { type: "tool_start", name: "Edit", file: "src/App.tsx" }
      },
      {
        id: "audit-2",
        runId: "run-1",
        threadId: "thread-1",
        eventType: "approval_request",
        createdAt: 200,
        payload: { type: "approval_request", toolName: "Bash", command: "pnpm test" }
      }
    ];

    render(
      <RunDetailsPanel
        auditRecords={auditRecords}
        cwd="/Users/matrixy/project"
        modelLabel="Claude Sonnet"
        runState={runState}
        title="Audited run"
        onClose={vi.fn()}
        onRefreshAudit={vi.fn()}
      />
    );

    await user.click(screen.getByRole("button", { name: "持久审计" }));
    await user.type(screen.getByLabelText("搜索审计记录"), "bash");
    expect(screen.getByText("approval_request")).toBeInTheDocument();
    expect(screen.queryByText("tool_start")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "复制审计 JSON" }));
    expect(writeTextMock).toHaveBeenCalledWith(expect.stringContaining("approval_request"));
    expect(writeTextMock.mock.calls[0]?.[0]).not.toContain("src/App.tsx");
  });
});
