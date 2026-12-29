import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { applyAgentEvent, RECENT_EVENT_LIMIT } from "../utils/transcript";
import { RunDetailsPanel } from "./RunDetailsPanel";
import type { RunState } from "../types/app";

describe("RunDetailsPanel", () => {
  it("distinguishes full counts from available filtered events", async () => {
    const user = userEvent.setup();
    const state: RunState = {
      transcript: [], changedFiles: [], approval: "pending", expandedFiles: false, status: "running",
      events: [...Array(14).fill({ type: "error" }), ...Array(RECENT_EVENT_LIMIT).fill({ type: "text_delta" })]
    };
    const runState = applyAgentEvent(state, { type: "error", message: "latest" });
    render(<RunDetailsPanel runState={runState} modelLabel="Claude" title="History" onClose={vi.fn()} />);
    expect(screen.getByText(/只保留最近/)).toHaveTextContent(String(RECENT_EVENT_LIMIT));
    await user.click(screen.getByRole("button", { name: /错误 *15/ }));
    expect(within(screen.getByRole("region", { name: "运行过程" })).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("listitem")).toHaveTextContent("latest");
    expect(screen.queryByRole("button", { name: /显示更早/ })).not.toBeInTheDocument();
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
        cwd="/Users/dev/project"
        modelLabel="Claude Sonnet"
        runState={runState}
        title="Malformed events"
        onClose={vi.fn()}
      />
    );

    const panel = screen.getByRole("complementary", { name: "运行详情" });
    expect(within(panel).getByText("Malformed events")).toBeInTheDocument();
    expect(within(panel).getAllByText("运行结束")).toHaveLength(2);
    expect(within(panel).getByText("其他事件")).toBeInTheDocument();
  });

  it("reads as steps: names tools, merges streamed text and pages through older steps", async () => {
    const user = userEvent.setup();
    const tools = Array.from({ length: 12 }, (_, i) => [
      { type: "tool_start", toolUseId: "t" + i, name: "Read", input: { file_path: `src/${i}.ts` } },
      { type: "tool_stop", toolUseId: "t" + i, isError: i === 11 }
    ]).flat();
    const runState: RunState = {
      transcript: [], changedFiles: [], approval: "pending", expandedFiles: false, status: "error", error: "HTTP 502",
      events: [{ type: "result", subtype: "error_max_turns" }, ...tools, ...Array(40).fill({ type: "text_delta", text: "x" })]
    };
    render(<RunDetailsPanel runState={runState} modelLabel="SDK · deepseek-chat" title="History" onClose={vi.fn()} />);
    const rows = () => within(screen.getByRole("region", { name: "运行过程" })).getAllByRole("listitem");
    expect(screen.getByText("HTTP 502")).toBeInTheDocument();
    expect(rows()[0]).toHaveTextContent(/输出正文×40/);
    expect(rows()[1]).toHaveTextContent("工具失败Read");
    expect(rows()[2]).toHaveTextContent("Read · src/11.ts");
    expect(rows()).toHaveLength(20);
    expect(screen.queryByText("error_max_turns")).toBeNull();
    await user.click(screen.getByRole("button", { name: "显示更早的 6 条" }));
    expect(rows()).toHaveLength(26);
    await user.click(screen.getByRole("button", { name: "错误1" }));
    expect(rows()).toHaveLength(1);
    expect(screen.getByText("error_max_turns")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /审批/ })).toBeNull();
  });
});
