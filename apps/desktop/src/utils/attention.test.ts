import { expect, it } from "vitest";
import type { Bot } from "./bots";
import type { BotItem } from "@app/protocol";
import type { RunState, TaskRun, ThreadItem, WorkspaceState } from "../types/app";
import { attentionItems } from "./attention";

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
  return { id: "task1", threadId: "t1", prompt: "", status: "running", createdAt: 1, ...patch };
}
function bot(patch: Partial<Bot> = {}): Bot {
  return { id: "b1", name: "助手", instructions: "", memory: "", ...patch };
}
function item(patch: Partial<BotItem> = {}): BotItem {
  return { id: "i1", title: "待定", doneMeans: "", status: "needs_you", createdAt: "t", updatedAt: "t", ...patch };
}
const resumable = () => true;

it("reports one item per source", () => {
  const threads = [thread("approvalThread"), thread("planThread"), thread("stoppedThread")];
  const result = attentionItems({
    state: state({
      runStateByThread: { approvalThread: run({ pendingApprovalId: "p1" }) },
      taskRunsById: { r: task({ threadId: "stoppedThread", interrupted: true, createdAt: 5 }) },
    }),
    threads, waiting: new Set(["planThread"]), resumable, bots: [bot()], botItems: { b1: [item()] },
  });
  expect(result.map(x => x.kind).sort()).toEqual(["approval", "botItem", "interrupted", "plan"]);
});

it("counts a session with both a pending approval and a plan to confirm only once, as the approval", () => {
  const threads = [thread("t1")];
  const result = attentionItems({
    state: state({ runStateByThread: { t1: run({ pendingApprovalId: "p1" }) } }),
    threads, waiting: new Set(["t1"]), resumable, bots: [], botItems: {},
  });
  expect(result).toHaveLength(1);
  expect(result[0]!.kind).toBe("approval");
});

it("ignores an interrupted task once a newer task for the same thread exists", () => {
  const threads = [thread("t1")];
  const result = attentionItems({
    state: state({
      taskRunsById: {
        old: task({ id: "old", threadId: "t1", interrupted: true, createdAt: 1 }),
        fresh: task({ id: "fresh", threadId: "t1", interrupted: false, createdAt: 2 }),
      },
    }),
    threads, waiting: new Set(), resumable, bots: [], botItems: {},
  });
  expect(result).toEqual([]);
});

it("excludes a deleted thread's interrupted task", () => {
  const result = attentionItems({
    state: state({ taskRunsById: { r: task({ threadId: "deleted", interrupted: true, createdAt: 1 }) } }),
    threads: [], waiting: new Set(), resumable, bots: [], botItems: {},
  });
  expect(result).toEqual([]);
});

it("excludes a deleted bot's needs-you item", () => {
  const result = attentionItems({
    state: state(), threads: [], waiting: new Set(), resumable, bots: [], botItems: { gone: [item()] },
  });
  expect(result).toEqual([]);
});

it("only counts bot items that need the user", () => {
  const result = attentionItems({
    state: state(), threads: [], waiting: new Set(), resumable, bots: [bot()],
    botItems: { b1: [item({ id: "a", status: "needs_you" }), item({ id: "b", status: "active" })] },
  });
  expect(result).toHaveLength(1);
  expect(result[0]!.kind).toBe("botItem");
});

it("skips an interrupted task the recovery logic says cannot resume", () => {
  const threads = [thread("t1")];
  const result = attentionItems({
    state: state({ taskRunsById: { r: task({ threadId: "t1", interrupted: true, createdAt: 1 }) } }),
    threads, waiting: new Set(), resumable: () => false, bots: [], botItems: {},
  });
  expect(result).toEqual([]);
});
