import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TasksPage } from "./TasksPage";
import type { RunState, TaskRun, ThreadItem, WorkspaceState } from "../types/app";
import type { AttentionItem } from "../utils/attention";
import { clearUsageRecords } from "../utils/usageStats";

function run(patch: Partial<RunState> = {}): RunState {
  return { transcript: [], events: [], changedFiles: [], approval: "pending", expandedFiles: false, status: "idle", ...patch };
}
function thread(id: string, patch: Partial<ThreadItem> = {}): ThreadItem {
  return { id, title: id, age: "", status: "active", ...patch };
}
function state(patch: Partial<WorkspaceState> = {}): WorkspaceState {
  return { projects: [], activeThreadId: "t1", runStateByThread: {}, taskRunsById: {}, ...patch };
}
function task(patch: Partial<TaskRun> = {}): TaskRun {
  return { id: "task1", threadId: "t1", prompt: "任务提示", status: "running", createdAt: 1, ...patch };
}

function baseProps(overrides: Partial<Parameters<typeof TasksPage>[0]> = {}) {
  return {
    state: state(),
    threads: [] as ThreadItem[],
    jump: vi.fn(),
    restore: vi.fn(async () => undefined),
    resume: vi.fn(),
    resumeCwd: () => undefined,
    unread: new Set<string>(),
    waiting: new Set<string>(),
    stop: vi.fn(),
    retry: vi.fn(),
    attention: [] as AttentionItem[],
    onOpenItem: vi.fn(),
    ...overrides
  };
}

beforeEach(() => {
  localStorage.clear();
  clearUsageRecords();
});

describe("分组顺序", () => {
  it("renders 等你处理、执行中、已完成、异常与取消 in that order", () => {
    const threads = [thread("running-t"), thread("done-t"), thread("failed-t")];
    const attention: AttentionItem[] = [
      { key: "approval:t1", kind: "approval", threadId: "t1", title: "待审批会话", detail: "需要确认" }
    ];
    const taskRunsById = {
      running: task({ id: "running", threadId: "running-t", status: "running" }),
      done: task({ id: "done", threadId: "done-t", status: "complete" }),
      failed: task({ id: "failed", threadId: "failed-t", status: "error" })
    };
    render(<TasksPage {...baseProps({ threads, attention, state: state({ taskRunsById }) })} />);
    const headings = screen.getAllByRole("heading", { level: 3 }).map(h => h.textContent);
    expect(headings).toEqual([
      expect.stringMatching(/^等你处理/),
      expect.stringMatching(/^执行中/),
      expect.stringMatching(/^已完成/),
      expect.stringMatching(/^异常与取消/)
    ]);
  });
});

it("clicking a bot's 待办 item calls onOpenItem", async () => {
  const user = userEvent.setup();
  const onOpenItem = vi.fn();
  const attention: AttentionItem[] = [
    { key: "botItem:b1:i1", kind: "botItem", botId: "b1", title: "助手", detail: "请确认下一步" }
  ];
  render(<TasksPage {...baseProps({ attention, onOpenItem })} />);
  await user.click(screen.getByRole("button", { name: /助手/ }));
  expect(onOpenItem).toHaveBeenCalledWith(attention[0]);
});

describe("任务操作按钮", () => {
  it("停止 calls stop for a running task", async () => {
    const user = userEvent.setup();
    const stop = vi.fn();
    const threads = [thread("t1")];
    const taskRunsById = { a: task({ status: "running" }) };
    render(<TasksPage {...baseProps({ threads, stop, state: state({ taskRunsById }) })} />);
    await user.click(screen.getByRole("button", { name: "停止" }));
    expect(stop).toHaveBeenCalledWith("t1");
  });

  it("重试 calls retry for a failed task", async () => {
    const user = userEvent.setup();
    const retry = vi.fn();
    const threads = [thread("t1")];
    const taskRunsById = { a: task({ status: "error" }) };
    render(<TasksPage {...baseProps({ threads, retry, state: state({ taskRunsById }) })} />);
    await user.click(screen.getByRole("button", { name: "重试" }));
    expect(retry).toHaveBeenCalledWith(taskRunsById.a);
  });

  it("继续 (resume) calls resume for an interrupted, resumable attention item", async () => {
    const user = userEvent.setup();
    const resume = vi.fn();
    const interruptedTask = task({ status: "error", interrupted: true });
    const attention: AttentionItem[] = [
      { key: "interrupted:t1", kind: "interrupted", threadId: "t1", title: "t1", detail: "已中断，可继续", task: interruptedTask }
    ];
    render(<TasksPage {...baseProps({ attention, resume, state: state({ runStateByThread: { t1: run() } }) })} />);
    await user.click(screen.getByRole("button", { name: "从中断处继续" }));
    expect(resume).toHaveBeenCalledWith(interruptedTask);
  });

  it("回退本轮 calls restore for a task with a checkpoint", async () => {
    const user = userEvent.setup();
    const restore = vi.fn(async () => undefined);
    const threads = [thread("t1")];
    const taskRunsById = { a: task({ status: "complete", checkpoint: "cp-1" }) };
    render(<TasksPage {...baseProps({ threads, restore, state: state({ taskRunsById }) })} />);
    await user.click(screen.getByRole("button", { name: "回退本轮" }));
    expect(restore).toHaveBeenCalledWith(taskRunsById.a);
  });
});

describe("定时自动化", () => {
  it("adds, toggles, deletes and immediately runs a rule", async () => {
    const user = userEvent.setup();
    const onSaveAutomations = vi.fn();
    const onRunAutomation = vi.fn();
    const { rerender } = render(<TasksPage {...baseProps({ onSaveAutomations, onRunAutomation })} />);
    await user.click(screen.getByRole("tab", { name: "定时" }));

    await user.type(screen.getByLabelText("定时执行指令"), "巡检项目");
    await user.click(screen.getByRole("button", { name: "添加定时任务" }));
    expect(onSaveAutomations).toHaveBeenCalledWith([
      expect.objectContaining({ prompt: "巡检项目" })
    ]);

    const rule = onSaveAutomations.mock.calls[0][0][0];
    rerender(<TasksPage {...baseProps({ onSaveAutomations, onRunAutomation, automations: [rule] })} />);
    await user.click(screen.getByRole("tab", { name: "定时" }));

    await user.click(screen.getByRole("button", { name: "立即运行" }));
    expect(onRunAutomation).toHaveBeenCalledWith(rule);

    await user.click(screen.getByLabelText(`启用 ${rule.name}`));
    expect(onSaveAutomations).toHaveBeenCalledWith([
      expect.objectContaining({ id: rule.id, enabled: false })
    ]);

    await user.click(screen.getByRole("button", { name: "删除" }));
    expect(onSaveAutomations).toHaveBeenCalledWith([]);
  });
});

describe("用量统计", () => {
  it("switches between 7-day and 30-day views", async () => {
    const user = userEvent.setup();
    render(<TasksPage {...baseProps()} />);
    await user.click(screen.getByRole("tab", { name: "用量" }));
    const range = screen.getByRole("group", { name: "统计周期" });
    expect(within(range).getByRole("button", { name: "近 7 天" })).toHaveAttribute("aria-pressed", "true");
    await user.click(within(range).getByRole("button", { name: "近 30 天" }));
    expect(within(range).getByRole("button", { name: "近 30 天" })).toHaveAttribute("aria-pressed", "true");
    expect(within(range).getByRole("button", { name: "近 7 天" })).toHaveAttribute("aria-pressed", "false");
  });
});

it("collapses completed tasks independently of running tasks", async () => {
  const user = userEvent.setup();
  const taskRunsById = {
    task1: task(),
    done: task({ id: "done", threadId: "t2", status: "complete" })
  };
  render(<TasksPage {...baseProps({ threads: [thread("t1"), thread("t2")], state: state({ taskRunsById }) })} />);
  const toggle = screen.getByRole("button", { name: /^已完成/ });
  await user.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByText(/^t2 ·/)).toBeNull();
  expect(screen.getByText(/^t1 ·/)).toBeInTheDocument();
  await user.click(toggle);
  expect(screen.getByText(/^t2 ·/)).toBeInTheDocument();
});
