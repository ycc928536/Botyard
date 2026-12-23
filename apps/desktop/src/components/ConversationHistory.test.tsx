import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ConversationHistory } from "./ConversationHistory";

const tools = Array.from({ length: 5 }, (_, i) => ({ id: String(i), tone: "tool" as const, text: "Read: file" + i }));

it("keeps all tool sequences collapsed by default until clicked", () => {
  render(<ConversationHistory messages={[...tools, { id: "break", text: "ok" },
    { id: "a", tone: "tool", text: "first" }, { id: "b", tone: "tool", text: "second" }]} running={false} />);
  expect(screen.queryByText("file0")).toBeNull();
  expect(screen.queryByText("first")).toBeNull();
  const toggle = screen.getByRole("button", { name: /5 条工具记录/ });
  fireEvent.click(toggle);
  expect(screen.getByText("file0")).toBeVisible();
  fireEvent.click(toggle);
  expect(screen.queryByText("file0")).toBeNull();
});

it("keeps an active tool group collapsed while running until the user expands it", () => {
  const view = render(<ConversationHistory messages={tools} running />);
  expect(screen.queryByText("file4")).toBeNull();
  expect(screen.getByText("运行中")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /5 条工具记录/ }));
  expect(screen.getByText("file4")).toBeVisible();
  view.rerender(<ConversationHistory messages={tools} running={false} />);
  expect(screen.getByText("file4")).toBeVisible();
});

it("keeps tool groups folded by default in a group chat, even while running", () => {
  render(<ConversationHistory messages={tools} running collapsible />);
  expect(screen.queryByText("file4")).toBeNull();
  expect(screen.getByText("运行中")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /5 条工具记录/ }));
  expect(screen.getByText("file4")).toBeVisible();
});

it("pages by 80 and anchors the old viewport", () => {
  const messages = Array.from({ length: 161 }, (_, i) => ({ id: String(i), tone: "user" as const, text: "entry" + i }));
  const { container } = render(<section className="conversation"><ConversationHistory messages={messages} running={false} /></section>);
  const element = container.querySelector("section")!;
  Object.defineProperty(element, "scrollHeight", { get: () => element.querySelectorAll(".agent-line").length * 10 });
  element.scrollTop = 15;
  expect(screen.queryByText("entry80")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /加载更早/ }));
  expect(element.scrollTop).toBe(815);
  expect(screen.getByText("entry1")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /加载更早/ }));
  expect(screen.getByText("entry0")).toBeVisible();
  expect(screen.queryByRole("button", { name: /加载更早/ })).toBeNull();
});

it("combines member step labels with their reply and groups the same author across tool activity", () => {
  const messages = [
    { id: "1", text: "开发 · 临时成员 · 1/2", tone: "subtle" as const },
    { id: "2", text: "检查配置", author: "开发" },
    { id: "3", text: "Read: config", tone: "tool" as const },
    { id: "4", text: "检查完成", author: "开发" },
    { id: "5", text: "请继续", tone: "user" as const },
    { id: "6", text: "开始验证", author: "开发" }
  ];
  const { container } = render(<ConversationHistory messages={messages} running={false} collapsible />);
  expect(screen.getByText("临时成员 · 1/2")).toBeVisible();
  expect(container.querySelectorAll(".reply-author")).toHaveLength(2);
  expect(screen.getByText("检查完成")).toBeVisible();
  expect(screen.getAllByRole("button", { name: "复制回复" })).toHaveLength(3);
});

it("preserves standalone system progress until a matching author replies", () => {
  const messages = [{ id: "1", text: "开发 · 1/2", tone: "subtle" as const }];
  render(<ConversationHistory messages={messages} running collapsible />);
  expect(screen.getByText("开发 · 1/2")).toBeVisible();
});

it("retries only the latest finished response or failure, never a previous turn", () => {
  const onRetry = vi.fn();
  const user = { id: "u", tone: "user" as const, text: "检查" };
  const messages = [user, { id: "a", text: "第一段" }, { id: "b", text: "第二段" }, ...tools];
  const view = render(<ConversationHistory messages={messages} running onRetry={onRetry} />);
  expect(screen.queryByRole("button", { name: "重试" })).toBeNull();
  view.rerender(<ConversationHistory messages={messages} running={false} onRetry={onRetry} />);
  const retry = screen.getByRole("button", { name: "重试" });
  expect(retry.closest(".agent-line")).toHaveTextContent("第二段");
  fireEvent.click(retry);
  expect(onRetry).toHaveBeenCalledOnce();
  view.rerender(<ConversationHistory messages={[...messages, { id: "e", tone: "error", text: "失败" }]} running={false} onRetry={onRetry} />);
  expect(screen.getByRole("button", { name: "重试" }).closest(".agent-line")).toHaveClass("error");
  view.rerender(<ConversationHistory messages={[...messages, { ...user, id: "u2" }]} running={false} onRetry={onRetry} />);
  expect(screen.queryByRole("button", { name: "重试" })).toBeNull();
});
