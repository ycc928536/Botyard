import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "./App";

describe("App MVP interactions", () => {
  it("creates a local thread from the sidebar", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getAllByRole("button", { name: "新对话" })[0]);

    expect(screen.getByText("新线程已创建。这个 MVP 现在会保留当前线程的本地假运行状态。")).toBeInTheDocument();
  });

  it("switches between sidebar threads", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "比较 Claude Code 和 Codex1 小时" }));

    expect(screen.getByText("这个线程还没有运行记录。输入一个任务后，MVP 会模拟 Claude Code 的响应、工具调用和 diff 结果。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "比较 Claude Code 和 Codex1 小时" })).toHaveClass("active");
  });

  it("keeps empty prompts disabled and submits a prompt with Enter", async () => {
    const user = userEvent.setup();
    render(<App />);
    const composer = screen.getByPlaceholderText("要求后续变更");
    const sendButton = screen.getByRole("button", { name: "Send message" });

    expect(sendButton).toBeDisabled();

    await user.type(composer, "把侧边栏变成可交互");
    expect(sendButton).toBeEnabled();
    await user.keyboard("{Enter}");

    expect(composer).toHaveValue("");
    expect(screen.getByText("把侧边栏变成可交互")).toBeInTheDocument();
    expect(screen.getByText("已编辑 4 个文件")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "再显示 1 个文件⌄" })).toBeInTheDocument();
  });

  it("supports diff expansion, approval, and revert state", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "再显示 3 个文件⌄" }));
    expect(screen.getByText("docs/superpowers/plans/implementation.md")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "收起文件⌃" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "审核" }));
    expect(screen.getByText("已标记为审核通过")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "撤销 ↶" }));
    expect(screen.getByText("已撤销这组变更")).toBeInTheDocument();
  });
});
