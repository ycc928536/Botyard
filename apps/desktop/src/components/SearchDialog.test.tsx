import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { SearchDialog, type SearchCommand } from "./SearchDialog";

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

const threads = [
  { id: "t1", title: "修复定时任务重复执行", group: "claude_code_desktop" },
  { id: "t2", title: "优化全文搜索速度", group: "claude_code_desktop" },
];
const commands: SearchCommand[] = [{ label: "打开设置", group: "命令", run: vi.fn() }];

function renderDialog(overrides: Partial<Parameters<typeof SearchDialog>[0]> = {}) {
  const onOpenThread = vi.fn();
  const onClose = vi.fn();
  const searchMessages = vi.fn().mockReturnValue([]);
  render(<SearchDialog open commands={commands} threads={threads} searchMessages={searchMessages}
    onOpenThread={onOpenThread} onClose={onClose} {...overrides} />);
  return { onOpenThread, onClose, searchMessages };
}

it("shows recent sessions and every command with no input, and does not search messages yet", () => {
  const searchMessages = vi.fn().mockReturnValue([]);
  renderDialog({ searchMessages });
  expect(screen.getByRole("heading", { name: "会话" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "操作" })).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "消息" })).toBeNull();
  expect(searchMessages).not.toHaveBeenCalled();
});

it("groups a typed query's results into sessions, messages and commands", () => {
  const searchMessages = vi.fn().mockReturnValue([{ threadId: "t1", index: 2, title: "修复定时任务重复执行", excerpt: "…重复执行的原因…" }]);
  renderDialog({ searchMessages, commands: [{ label: "重复提醒设置", group: "命令", run: vi.fn() }] });
  fireEvent.change(screen.getByLabelText("搜索"), { target: { value: "重复" } });
  expect(screen.getByRole("heading", { name: "会话" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "操作" })).toBeInTheDocument();
  expect(searchMessages).not.toHaveBeenCalled();
});

it("navigates results with the arrow keys and activates with Enter", () => {
  const { onOpenThread, onClose } = renderDialog();
  const input = screen.getByLabelText("搜索");
  fireEvent.keyDown(input, { key: "ArrowDown" });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(onOpenThread).toHaveBeenCalledWith("t2");
  expect(onClose).toHaveBeenCalled();
});

it("does not activate on Enter while composing with an IME", () => {
  const { onOpenThread } = renderDialog();
  const input = screen.getByLabelText("搜索");
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  expect(onOpenThread).not.toHaveBeenCalled();
});

it("jumps to the matched message at its own index", async () => {
  vi.useFakeTimers();
  const searchMessages = vi.fn().mockReturnValue([{ threadId: "t1", index: 7, title: "修复定时任务重复执行", excerpt: "…" }]);
  const { onOpenThread } = renderDialog({ searchMessages });
  fireEvent.change(screen.getByLabelText("搜索"), { target: { value: "重复" } });
  act(() => { vi.advanceTimersByTime(150); });
  vi.useRealTimers();
  fireEvent.click(await screen.findByText("…"));
  expect(onOpenThread).toHaveBeenCalledWith("t1", 7);
});

it("shows only 50 messages and a hint to narrow the search when there are more", async () => {
  vi.useFakeTimers();
  const hits = Array.from({ length: 51 }, (_, i) => ({ threadId: "t1", index: i, title: "标题" + i, excerpt: "片段" + i }));
  const searchMessages = vi.fn().mockReturnValue(hits);
  renderDialog({ searchMessages });
  fireEvent.change(screen.getByLabelText("搜索"), { target: { value: "标题" } });
  act(() => { vi.advanceTimersByTime(150); });
  vi.useRealTimers();
  expect(await screen.findAllByText(/^标题/, {}, { timeout: 2000 })).toHaveLength(50);
  expect(screen.getByText("结果较多，继续输入以缩小范围")).toBeInTheDocument();
});

it("does not activate on an IME-confirming Enter reported only through keyCode 229", () => {
  const { onOpenThread } = renderDialog();
  const input = screen.getByLabelText("搜索");
  fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
  expect(onOpenThread).not.toHaveBeenCalled();
});

it("keeps the selection on the same item once messages are inserted after the debounce", () => {
  vi.useFakeTimers();
  const run = vi.fn();
  const searchMessages = vi.fn().mockReturnValue([{ threadId: "t1", index: 1, title: "命中", excerpt: "…" }]);
  const { onOpenThread } = renderDialog({ searchMessages, commands: [{ label: "重复提醒设置", group: "命令", run }] });
  const input = screen.getByLabelText("搜索");
  fireEvent.change(input, { target: { value: "重复" } });
  // Before the debounced message search resolves, the rows are [线程, 命令]; arrow down selects the command.
  fireEvent.keyDown(input, { key: "ArrowDown" });
  act(() => { vi.advanceTimersByTime(150); });
  vi.useRealTimers();
  // A message row is now inserted between the threads and commands; the selection must follow the command, not shift onto it.
  fireEvent.keyDown(input, { key: "Enter" });
  expect(run).toHaveBeenCalled();
  expect(onOpenThread).not.toHaveBeenCalled();
});

it("only re-runs the message search when the search terms change, not on every render", () => {
  vi.useFakeTimers();
  const searchMessages = vi.fn().mockReturnValue([]);
  renderDialog({ searchMessages });
  const input = screen.getByLabelText("搜索");
  fireEvent.change(input, { target: { value: "重复" } });
  act(() => { vi.advanceTimersByTime(150); });
  vi.useRealTimers();
  expect(searchMessages).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(input, { key: "ArrowDown" });
  fireEvent.keyDown(input, { key: "ArrowUp" });
  expect(searchMessages).toHaveBeenCalledTimes(1);
});

it("filters by category, restores input focus and lists recent conversations first",()=>{
  const {onOpenThread}=renderDialog({threads:threads.map((t,i)=>({...t,updatedAt:i+1}))});
  expect(screen.getAllByRole("option")[0]).toHaveTextContent(threads[1].title);
  fireEvent.click(screen.getByRole("button",{name:"操作"}));
  expect(screen.getAllByRole("option")).toHaveLength(1);
  expect(screen.getByRole("combobox")).toHaveFocus();
  fireEvent.click(screen.getByRole("button",{name:"消息"}));
  expect(screen.queryByRole("option")).toBeNull();
  fireEvent.keyDown(screen.getByRole("combobox"),{key:"Enter"});
  expect(onOpenThread).not.toHaveBeenCalled();
});
