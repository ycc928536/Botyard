import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TranscriptMessage } from "./TranscriptMessage";

afterEach(() => { vi.unstubAllGlobals(); });

it("labels bot replies and copies the original Markdown without author metadata", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const message = { id: "a", author: "架构规划师", text: "## 结论\n\n**保留**现有配置" };
  render(<TranscriptMessage index={0} message={message} />);
  expect(screen.getByText(message.author)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "复制回复" }));
  expect(await screen.findByText("已复制")).toBeVisible();
  expect(writeText).toHaveBeenCalledWith(message.text);
});

it("provides manual copy feedback when clipboard access is unavailable", async () => {
  vi.stubGlobal("navigator", { clipboard: undefined });
  render(<TranscriptMessage index={2} message={{ id: "a", text: "结果" }} />);
  fireEvent.click(screen.getByRole("button", { name: "复制回复" }));
  expect(await screen.findByText("请手动复制")).toBeVisible();
});

it("keeps notices free of assistant labels and reply actions", () => {
  const message = { id: "s", author: "助手", text: "正在连接", tone: "subtle" as const };
  render(<TranscriptMessage index={1} message={message} />);
  expect(screen.queryByText(message.author)).toBeNull();
  expect(screen.queryByRole("button", { name: "复制回复" })).toBeNull();
});

describe("collapsible member replies", () => {
  const long = { id: "m", author: "开发工程师", text: "很长的回复。".repeat(120) };

  it("folds long group replies and expands them on demand", async () => {
    const user = userEvent.setup();
    render(<TranscriptMessage index={3} message={long} collapsible />);
    const toggle = screen.getByRole("button", { name: /展开全文/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(screen.getByRole("button", { name: "收起" })).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps the latest reply open, and short or non-group replies untouched", () => {
    const { unmount } = render(<TranscriptMessage index={3} message={long} collapsible latest />);
    expect(screen.getByRole("button", { name: "收起" })).toBeInTheDocument();
    unmount();
    render(<TranscriptMessage index={3} message={{ ...long, text: "短" }} collapsible />);
    expect(screen.queryByRole("button", { name: /展开全文|收起/ })).not.toBeInTheDocument();
    render(<TranscriptMessage index={4} message={long} />);
    expect(screen.queryByRole("button", { name: /展开全文/ })).not.toBeInTheDocument();
  });
});

it("copies just the original user text and sends the full message to the draft editor", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const message = { id: "u", tone: "user" as const, text: "检查项目", contextReferences: ["src/a.ts"] };
  const onEdit = vi.fn();
  render(<TranscriptMessage message={message} index={1} onEdit={onEdit} />);
  fireEvent.click(screen.getByRole("button", { name: "复制消息" }));
  expect(await screen.findByText("已复制")).toBeVisible();
  expect(writeText).toHaveBeenCalledWith(message.text);
  fireEvent.click(screen.getByRole("button", { name: "编辑消息" }));
  expect(onEdit).toHaveBeenCalledWith(message);
});

it("uses the bot's emoji avatar in group chat and marks wide content full width", () => {
  const base = { id: "m1", text: "已完成检查", tone: "normal" as const, author: "代码审查员", botId: "reviewer" };
  const { rerender, container } = render(
    <TranscriptMessage index={1} message={base} collapsible emoji="🔍" />
  );
  expect(screen.getByText("🔍")).toBeInTheDocument();
  expect(container.querySelector("[data-wide]")).toBeNull();

  // A reply containing a code block opts out of the bubble layout.
  rerender(<TranscriptMessage index={1} collapsible emoji="🔍"
    message={{ ...base, text: "看这里：\n\n```ts\nconst a = 1;\n```" }} />);
  expect(container.querySelector("[data-wide]")).not.toBeNull();
});

it("falls back to the name initial when the bot has no emoji", () => {
  render(<TranscriptMessage index={1} collapsible
    message={{ id: "m2", text: "回复", tone: "normal", author: "架构师", botId: "gone" }} />);
  expect(screen.getByText("架")).toBeInTheDocument();
});
