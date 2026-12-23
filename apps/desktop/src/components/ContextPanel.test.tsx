import { render, screen, fireEvent } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ContextIndicator, ContextPanel } from "./ContextPanel";

function props() {
  return {
    thread: { id: "t", title: "", age: "", status: "idle" as const, contextStart: "marker", summary: "旧摘要" },
    run: {
      status: "idle" as const, approval: "approved" as const, events: [], expandedFiles: false, changedFiles: [],
      transcript: [{ id: "old", text: "过期" }, { id: "marker", text: "界限" },
        { id: "new", text: "回复", tone: "normal" as const }]
    },
    busy: false, onReset: vi.fn()
  };
}

it("respects the boundary, retains the prior summary and confirms resets", () => {
  const data = props();
  render(<ContextPanel {...data} />);
  fireEvent.click(screen.getByText("压缩上下文"));
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(data.onReset).toHaveBeenCalledWith("旧摘要\n\n助手：回复");
  fireEvent.click(screen.getByText("清空上下文"));
  expect(data.onReset).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText("确认清空"));
  expect(data.onReset).toHaveBeenLastCalledWith("");
});

it("opens the panel in place and closes it on Escape", () => {
  const data = props();
  const onOpenChange = vi.fn();
  const { rerender } = render(<ContextIndicator {...data} open={false} onOpenChange={onOpenChange} />);
  const trigger = screen.getByRole("button", { name: /上下文/ });
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("dialog")).toBeNull();

  fireEvent.click(trigger);
  expect(onOpenChange).toHaveBeenCalledWith(true);

  rerender(<ContextIndicator {...data} open onOpenChange={onOpenChange} />);
  expect(screen.getByRole("dialog", { name: "上下文" })).toBeVisible();
  expect(screen.getByText("压缩上下文")).toBeVisible();

  fireEvent.keyDown(document, { key: "Escape" });
  expect(onOpenChange).toHaveBeenLastCalledWith(false);
});

it("flags a nearly full window on the chip itself", () => {
  const data = props();
  const { rerender } = render(<ContextIndicator {...data} open={false} onOpenChange={vi.fn()} />);
  expect(screen.getByRole("button", { name: /上下文/ })).not.toHaveClass("context-high");
  rerender(<ContextIndicator {...data} open={false} onOpenChange={vi.fn()}
    run={{ ...data.run, contextUsage: { totalTokens: 165000, maxTokens: 200000, model: "Claude" } }} />);
  expect(screen.getByRole("button", { name: /上下文/ })).toHaveClass("context-high");
});

it("avoids inactive actions for empty or busy conversations", () => {
  const data = props();
  const { rerender } = render(<ContextPanel {...data} thread={{...data.thread, summary:""}} run={{...data.run,transcript:[]}} />);
  expect(screen.getByText("还没有对话内容")).toBeVisible();
  expect(screen.queryByRole("button")).toBeNull();
  rerender(<ContextPanel {...data} busy />);
  expect(screen.getByText("任务结束后可管理上下文。")).toBeVisible();
  expect(screen.queryByRole("button")).toBeNull();
});

it("uses the SDK window snapshot instead of treating visible text as a capacity",()=>{
  const data=props();
  render(<ContextPanel {...data} run={{...data.run,contextUsage:{totalTokens:165000,maxTokens:200000,model:"Claude"}}}/>);
  expect(screen.getByText("82%")).toBeVisible();
  expect(screen.getByText("35K")).toBeVisible();
  expect(screen.getByText("上下文接近上限")).toBeVisible();
  expect(screen.queryByText("对话文本估算")).toBeNull();
});

it("lists SDK categories with token counts, shares and deferred entries", () => {
  const data = props();
  render(<ContextPanel {...data} run={{ ...data.run, contextUsage: {
    totalTokens: 100000, maxTokens: 400000, model: "Claude",
    categories: [
      { name: "Messages", tokens: 60000 }, { name: "MCP tools", tokens: 18000 },
      { name: "Free space", tokens: 300000 }, { name: "MCP tools (deferred)", tokens: 102600, deferred: true }
    ]
  } }} />);
  expect(screen.getByText("25%")).toBeVisible();
  expect(screen.getByText("消息")).toBeVisible();
  expect(screen.getByText("60K")).toBeVisible();
  expect(screen.getByText("15%")).toBeVisible();
  expect(screen.getByText("MCP tools (deferred)")).toBeVisible();
});
