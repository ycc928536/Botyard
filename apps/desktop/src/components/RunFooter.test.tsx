import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QUIET_AFTER_MS, RunProgress, RunSummary } from "./RunFooter";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it("points out a silent turn and offers to stop it", () => {
  const stop = vi.fn();
  let last = Date.now();
  render(<RunProgress thinking since={last} lastEventAt={() => last} toolRunning={false} onStop={stop} onShowDetails={() => {}} />);
  act(() => { vi.advanceTimersByTime(QUIET_AFTER_MS - 1000); });
  expect(screen.queryByRole("status")).toBeNull();
  act(() => { vi.advanceTimersByTime(1000); });
  expect(screen.getByRole("status")).toHaveTextContent("已 2 分钟没有新内容");
  fireEvent.click(screen.getByRole("button", { name: "停止运行" }));
  expect(stop).toHaveBeenCalled();
  last = Date.now();
  act(() => { vi.advanceTimersByTime(1000); });
  expect(screen.queryByRole("status")).toBeNull();
});

it("stays calm while a tool is running", () => {
  const started = Date.now();
  render(<RunProgress thinking={false} lastEventAt={() => started} toolRunning onStop={() => {}} onShowDetails={() => {}} />);
  act(() => { vi.advanceTimersByTime(QUIET_AFTER_MS * 3); });
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getByText("工具运行中…")).toBeInTheDocument();
});

it("skips a repeated file count but keeps timing and tool usage", () => {
  const run = { failed: false, durationMs: 2300, tools: 3, files: 4 };
  const { rerender } = render(<RunSummary run={run} />);
  expect(screen.getByText(/改动 4 个文件/)).toBeVisible();
  rerender(<RunSummary run={run} filesListed />);
  expect(screen.queryByText(/改动 4 个文件/)).toBeNull();
  expect(screen.getByText(/用时 .* · 3 次工具调用/)).toBeVisible();
});

it("leaves the failure itself to the error card", () => {
  const { container } = render(<RunSummary run={{ failed: true, durationMs: 0, tools: 0, files: 0 }} />);
  expect(container).toBeEmptyDOMElement();
});

it("says the engine is starting until its session is open", () => {
  const props = { thinking: true, lastEventAt: () => undefined, toolRunning: false, onStop: () => {}, onShowDetails: () => {} };
  const { rerender } = render(<RunProgress {...props} startingLabel="正在启动 Antigravity…" />);
  expect(screen.getByText("正在启动 Antigravity…")).toBeInTheDocument();
  rerender(<RunProgress {...props} />);
  expect(screen.getByText("思考中…")).toBeInTheDocument();
});

it("renders context percentage, compact token count and clock time when available", () => {
  const finishedAt = new Date(2026, 0, 1, 9, 33).getTime();
  render(
    <RunSummary
      run={{
        failed: false,
        durationMs: 65_000,
        tools: 2,
        files: 1,
        contextPct: 5.8,
        tokens: 58_300,
        finishedAt
      }}
    />
  );
  expect(screen.getByText(/5\.8% · 58\.3k/)).toBeVisible();
  expect(screen.getByText("09:33")).toBeVisible();
});
