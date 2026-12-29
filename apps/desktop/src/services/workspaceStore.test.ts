import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceState } from "../types/app";
import { loadWorkspaceState, normalizeWorkspaceState, persistWorkspaceState } from "./workspaceStore";

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock
}));

const defaultWorkspaceState: WorkspaceState = {
  activeThreadId: "thread-default",
  projects: [
    {
      id: "project-default",
      name: "default",
      path: "/tmp/default",
      threads: [{ id: "thread-default", title: "新对话", age: "刚刚", status: "active" }]
    }
  ],
  runStateByThread: {
    "thread-default": {
      transcript: [],
      events: [],
      changedFiles: [],
      approval: "pending",
      expandedFiles: false,
      status: "idle"
    }
  },
  taskRunsById: {}
};

describe("workspace store", () => {
  it("restores transcript authors and accepts older messages without authors", () => {
    const thread = defaultWorkspaceState.activeThreadId;
    const run = defaultWorkspaceState.runStateByThread[thread];
    const restored = normalizeWorkspaceState({ runStateByThread: { [thread]: {
      ...run, transcript: [{ id: "a", text: "hello", author: "Reviewer" }, { id: "b", text: "legacy" }]
    } } }, defaultWorkspaceState);
    expect(restored.runStateByThread[thread].transcript.map(item => item.author)).toEqual(["Reviewer", undefined]);
  });

  it("preserves botId and a settled approval record on a transcript message", () => {
    const thread = defaultWorkspaceState.activeThreadId;
    const run = defaultWorkspaceState.runStateByThread[thread];
    const restored = normalizeWorkspaceState({ runStateByThread: { [thread]: {
      ...run, transcript: [{
        id: "a", text: "pnpm test", tone: "subtle", botId: "bot-1",
        approval: { id: "appr-1", toolName: "Bash", summary: "pnpm test", decision: "allowed" }
      }]
    } } }, defaultWorkspaceState);
    expect(restored.runStateByThread[thread].transcript[0]).toMatchObject({
      botId: "bot-1",
      approval: { id: "appr-1", toolName: "Bash", summary: "pnpm test", decision: "allowed" }
    });
  });

  it("downgrades a persisted pending approval to expired on reload", () => {
    const thread = defaultWorkspaceState.activeThreadId;
    const run = defaultWorkspaceState.runStateByThread[thread];
    const restored = normalizeWorkspaceState({ runStateByThread: { [thread]: {
      ...run, transcript: [{
        id: "a", text: "pnpm test", tone: "subtle",
        approval: { id: "appr-1", toolName: "Bash", summary: "pnpm test", decision: "pending" }
      }]
    } } }, defaultWorkspaceState);
    expect(restored.runStateByThread[thread].transcript[0].approval?.decision).toBe("expired");
  });

  it("drops an approval record with an invalid decision entirely", () => {
    const thread = defaultWorkspaceState.activeThreadId;
    const run = defaultWorkspaceState.runStateByThread[thread];
    const restored = normalizeWorkspaceState({ runStateByThread: { [thread]: {
      ...run, transcript: [{
        id: "a", text: "pnpm test", tone: "subtle",
        approval: { id: "appr-1", toolName: "Bash", summary: "pnpm test", decision: "bogus" }
      }]
    } } } as unknown as Partial<WorkspaceState>, defaultWorkspaceState);
    expect(restored.runStateByThread[thread].transcript[0].approval).toBeUndefined();
  });

  it("keeps a valid lastRun summary and drops one with invalid fields", () => {
    const thread = defaultWorkspaceState.activeThreadId;
    const run = defaultWorkspaceState.runStateByThread[thread];
    const valid = normalizeWorkspaceState({ runStateByThread: { [thread]: {
      ...run, lastRun: { durationMs: 1200, tools: 3, files: 1, failed: false }
    } } }, defaultWorkspaceState);
    expect(valid.runStateByThread[thread].lastRun).toEqual({ durationMs: 1200, tools: 3, files: 1, failed: false });

    const invalid = normalizeWorkspaceState({ runStateByThread: { [thread]: {
      ...run, lastRun: { durationMs: -1, tools: 3, files: 1, failed: false }
    } } }, defaultWorkspaceState);
    expect(invalid.runStateByThread[thread].lastRun).toBeUndefined();

    const invalidFailed = normalizeWorkspaceState({ runStateByThread: { [thread]: {
      ...run, lastRun: { durationMs: 1200, tools: 3, files: 1, failed: "no" }
    } } } as unknown as Partial<WorkspaceState>, defaultWorkspaceState);
    expect(invalidFailed.runStateByThread[thread].lastRun).toBeUndefined();
  });

  it("keeps lastRun's optional tokens, contextPct and finishedAt across a reload", () => {
    const thread = defaultWorkspaceState.activeThreadId;
    const run = defaultWorkspaceState.runStateByThread[thread];
    const restored = normalizeWorkspaceState({ runStateByThread: { [thread]: {
      ...run, lastRun: { durationMs: 1200, tools: 3, files: 1, failed: false, tokens: 4200, tokensBasis: "turn", contextPct: 37, finishedAt: 1700000000000 }
    } } }, defaultWorkspaceState);
    expect(restored.runStateByThread[thread].lastRun).toEqual({
      durationMs: 1200, tools: 3, files: 1, failed: false, tokens: 4200, tokensBasis: "turn", contextPct: 37, finishedAt: 1700000000000
    });
  });

  it("drops a persisted lastRun.tokens that has no tokensBasis, since it predates turn-consumption tracking and is context occupancy, not real usage", () => {
    const thread = defaultWorkspaceState.activeThreadId;
    const run = defaultWorkspaceState.runStateByThread[thread];
    const restored = normalizeWorkspaceState({ runStateByThread: { [thread]: {
      ...run, lastRun: { durationMs: 1200, tools: 3, files: 1, failed: false, tokens: 90_000, contextPct: 37, finishedAt: 1700000000000 }
    } } }, defaultWorkspaceState);
    expect(restored.runStateByThread[thread].lastRun).toEqual({
      durationMs: 1200, tools: 3, files: 1, failed: false, contextPct: 37, finishedAt: 1700000000000
    });
  });

  it("preserves a transcript message's model/profile/effort meta across a reload", () => {
    const thread = defaultWorkspaceState.activeThreadId;
    const run = defaultWorkspaceState.runStateByThread[thread];
    const restored = normalizeWorkspaceState({ runStateByThread: { [thread]: {
      ...run, transcript: [{ id: "a", text: "done", meta: { profile: "sonnet", effort: "high" } }]
    } } }, defaultWorkspaceState);
    expect(restored.runStateByThread[thread].transcript[0].meta).toEqual({ profile: "sonnet", effort: "high" });

    const malformed = normalizeWorkspaceState({ runStateByThread: { [thread]: {
      ...run, transcript: [{ id: "a", text: "done", meta: { profile: 7, effort: "high" } }]
    } } } as unknown as Partial<WorkspaceState>, defaultWorkspaceState);
    expect(malformed.runStateByThread[thread].transcript[0].meta).toBeUndefined();
  });

  it("never restores session-local pending-approval fields from saved state", () => {
    const thread = defaultWorkspaceState.activeThreadId;
    const run = defaultWorkspaceState.runStateByThread[thread];
    const restored = normalizeWorkspaceState({ runStateByThread: { [thread]: {
      ...run,
      pendingApprovalInput: { command: "rm -rf /" },
      pendingApprovalDetails: { description: "danger" },
      approvalQueue: [{ id: "x", toolName: "Bash", message: "m", input: {} }]
    } } }, defaultWorkspaceState);
    const restoredRun = restored.runStateByThread[thread];
    expect(restoredRun.pendingApprovalInput).toBeUndefined();
    expect(restoredRun.pendingApprovalDetails).toBeUndefined();
    expect(restoredRun.approvalQueue).toBeUndefined();
  });

  beforeEach(() => {
    invokeMock.mockReset();
    localStorage.clear();
  });

  it("loads workspace state from the Tauri SQLite command", async () => {
    invokeMock.mockResolvedValue({
      activeThreadId: "thread-1",
      projects: [
        {
          id: "project-1",
          name: "demo-app",
          path: "/Users/dev/demo-app",
          threads: [{ id: "thread-1", title: "实现登录", age: "刚刚", status: "active" }]
        }
      ],
      runStateByThread: {
        "thread-1": {
          transcript: [{ id: "message-1", text: "hello", tone: "user" }],
          changedFiles: [],
          approval: "pending",
          expandedFiles: false,
          status: "complete"
        }
      }
    });

    const state = await loadWorkspaceState(defaultWorkspaceState);

    expect(invokeMock).toHaveBeenCalledWith("load_workspace_state");
    expect(state.activeThreadId).toBe("thread-1");
    expect(state.projects[0]).toMatchObject({
      name: "demo-app",
      path: "/Users/dev/demo-app"
    });
    expect(state.runStateByThread["thread-1"].transcript[0]).toMatchObject({
      text: "hello",
      tone: "user"
    });
  });

  it("persists workspace state through the Tauri command", async () => {
    invokeMock.mockResolvedValue(null);

    await persistWorkspaceState(defaultWorkspaceState);

    const { runStateByThread, ...state } = defaultWorkspaceState;
    expect(invokeMock).toHaveBeenCalledWith("save_workspace_state", {
      state, changed: runStateByThread, threadIds: Object.keys(runStateByThread)
    });
  });

  it("sends only the conversations that changed since the last successful save", async () => {
    const run = (text: string) => ({ ...Object.values(defaultWorkspaceState.runStateByThread)[0], transcript: [{ id: "m", text }] });
    const first = { ...defaultWorkspaceState, runStateByThread: { a: run("a1"), b: run("b1") } };
    const second = { ...first, runStateByThread: { ...first.runStateByThread, a: run("a2") } };
    const third = { ...second, runStateByThread: { a: second.runStateByThread.a } };
    const sent = () => { const args = invokeMock.mock.calls.at(-1)![1] as { changed: object; threadIds: string[] }; return [Object.keys(args.changed), args.threadIds]; };

    invokeMock.mockResolvedValue(null);
    await persistWorkspaceState(first);
    expect(sent()).toEqual([["a", "b"], ["a", "b"]]);
    invokeMock.mockRejectedValueOnce(new Error("disk full"));
    await persistWorkspaceState(second);
    expect(sent()).toEqual([["a"], ["a", "b"]]);
    await persistWorkspaceState(second);
    expect(sent()).toEqual([["a"], ["a", "b"]]);
    await persistWorkspaceState(third);
    expect(sent()).toEqual([[], ["a"]]);
  });

  it("reports an unreadable database on desktop instead of showing defaults", async () => {
    const previous = window.__TAURI_INTERNALS__;
    window.__TAURI_INTERNALS__ = {};
    try {
      invokeMock.mockRejectedValueOnce(new Error("database is locked"));
      await expect(loadWorkspaceState(defaultWorkspaceState)).rejects.toThrow("无法读取聊天记录");
    } finally { window.__TAURI_INTERNALS__ = previous; }
  });

  it("falls back to localStorage when Tauri commands are unavailable", async () => {
    invokeMock.mockRejectedValue(new Error("not in tauri"));

    await persistWorkspaceState(defaultWorkspaceState);

    expect(localStorage.getItem("codebench.workspaceState")).toContain("project-default");
  });

  it("never persists the current approval's raw input, details or queue", async () => {
    invokeMock.mockResolvedValue(null);
    const thread = defaultWorkspaceState.activeThreadId;
    const withPendingApproval: WorkspaceState = {
      ...defaultWorkspaceState,
      runStateByThread: {
        [thread]: {
          ...defaultWorkspaceState.runStateByThread[thread],
          pendingApprovalInput: { command: "echo API_TOKEN=abc123" },
          pendingApprovalDetails: { description: "danger" },
          approvalQueue: [{ id: "x", toolName: "Bash", message: "m", input: { secret: "abc123" } }]
        }
      }
    };

    await persistWorkspaceState(withPendingApproval);

    const [, { changed: persisted }] = invokeMock.mock.calls[0] as [string, { changed: WorkspaceState["runStateByThread"] }];
    const persistedRun = persisted[thread] as Record<string, unknown>;
    expect(persistedRun.pendingApprovalInput).toBeUndefined();
    expect(persistedRun.pendingApprovalDetails).toBeUndefined();
    expect(persistedRun.approvalQueue).toBeUndefined();
    expect(JSON.stringify(persisted)).not.toContain("abc123");
  });

  it("never persists pending-approval message/id/tool-name or approval-action fields, since they are invalid after a restart", async () => {
    invokeMock.mockResolvedValue(null);
    const thread = defaultWorkspaceState.activeThreadId;
    const withPendingApproval: WorkspaceState = {
      ...defaultWorkspaceState,
      runStateByThread: {
        [thread]: {
          ...defaultWorkspaceState.runStateByThread[thread],
          pendingApprovalId: "approval-1",
          pendingApprovalMessage: "echo API_TOKEN=abc123 需要审批",
          pendingApprovalToolName: "Bash",
          approvalActionPending: true,
          approvalActionError: "失败",
          approvalActionStalled: true
        }
      }
    };

    await persistWorkspaceState(withPendingApproval);

    const [, { changed: persisted }] = invokeMock.mock.calls[0] as [string, { changed: WorkspaceState["runStateByThread"] }];
    const persistedRun = persisted[thread] as Record<string, unknown>;
    expect(persistedRun.pendingApprovalId).toBeUndefined();
    expect(persistedRun.pendingApprovalMessage).toBeUndefined();
    expect(persistedRun.pendingApprovalToolName).toBeUndefined();
    expect(persistedRun.approvalActionPending).toBeUndefined();
    expect(persistedRun.approvalActionError).toBeUndefined();
    expect(persistedRun.approvalActionStalled).toBeUndefined();
    expect(JSON.stringify(persisted)).not.toContain("abc123");
  });

  it("normalizes invalid state and resets running threads to idle", () => {
    const state = normalizeWorkspaceState({
      activeThreadId: "thread-1",
      projects: [
        {
          id: "project-1",
          name: "demo-app",
          path: "/Users/dev/demo-app",
          threads: [{ id: "thread-1", title: "新对话", age: "刚刚", status: "active" }]
        }
      ],
      runStateByThread: {
        "thread-1": {
          transcript: [{ id: "message-1", text: "pending task" }],
          events: [],
          changedFiles: [],
          approval: "pending",
          expandedFiles: false,
          status: "running"
        }
      }
    }, defaultWorkspaceState);

    expect(state.activeThreadId).toBe("thread-1");
    expect(state.runStateByThread["thread-1"].status).toBe("idle");
  });

  it("preserves untouched queue entries but never replays interrupted work or stale approvals", () => {
    const state = normalizeWorkspaceState({
      ...defaultWorkspaceState,
      chats:[{id:"waiting",title:"waiting",age:"",status:"idle"}],
      taskRunsById: {
        "run-queued": {
          id: "run-queued",
          threadId: "waiting",
          prompt: "queued work",
          cwd: "/tmp/default",
          sessionId: "session-queued",
          status: "queued",
          createdAt: 1
        },
        "run-interrupted": {
          id: "run-interrupted",
          threadId: "thread-default",
          prompt: "interrupted work",
          status: "running",
          createdAt: 2,
          startedAt: 3
        }
      }
    }, defaultWorkspaceState);

    expect(state.taskRunsById["run-queued"]).toMatchObject({
      status: "queued",
      prompt: "queued work",
      sessionId: "session-queued"
    });
    expect(state.taskRunsById["run-interrupted"]).toMatchObject({status:"error", interrupted:true, startedAt:3});
    const previous = state.runStateByThread["thread-default"];
    const restored=normalizeWorkspaceState({...state, taskRunsById:{ "run-interrupted":state.taskRunsById["run-interrupted"] },
      runStateByThread:{"thread-default":{...previous,status:"running",pendingApprovalId:"old"}}},defaultWorkspaceState);
    expect(restored.runStateByThread["thread-default"].status).toBe("error");
    expect(restored.runStateByThread["thread-default"].pendingApprovalId).toBeUndefined();
  });

  it("preserves an isolated thread workspace and branch", () => {
    const state = normalizeWorkspaceState({
      ...defaultWorkspaceState,
      projects: [{
        ...defaultWorkspaceState.projects[0],
        threads: [{
          id: "thread-isolated",
          title: "隔离任务",
          age: "刚刚",
          status: "active",
          cwd: "/tmp/codebench/worktrees/task-1",
          branch: "codebench/task-task-1",
          workspaceMode: "isolated"
        }]
      }],
      activeThreadId: "thread-isolated",
      runStateByThread: {}
    }, defaultWorkspaceState);

    expect(state.projects[0].threads[0]).toMatchObject({
      cwd: "/tmp/codebench/worktrees/task-1",
      branch: "codebench/task-task-1",
      workspaceMode: "isolated"
    });
  });

  it("preserves the agy runtime and model, and still reads old data that has neither", () => {
    const withAgy = normalizeWorkspaceState({
      ...defaultWorkspaceState,
      agyModel: "example-model-high",
      projects: [{
        ...defaultWorkspaceState.projects[0],
        threads: [{ ...defaultWorkspaceState.projects[0].threads[0], runtime: "agy" }]
      }]
    }, defaultWorkspaceState);

    expect(withAgy.agyModel).toBe("example-model-high");
    expect(withAgy.projects[0].threads[0].runtime).toBe("agy");

    const old = normalizeWorkspaceState({
      ...defaultWorkspaceState,
      projects: [{
        ...defaultWorkspaceState.projects[0],
        threads: [{ ...defaultWorkspaceState.projects[0].threads[0] }]
      }]
    }, defaultWorkspaceState);

    expect(old.agyModel).toBeUndefined();
    expect(old.projects[0].threads[0].runtime).toBeUndefined();
  });
});

it("migrates bot and team chats once and cancels tasks tied to their old workspace", () => {
  const source = defaultWorkspaceState.projects[0];
  const bot = { ...source.threads[0], botMain: true, botId: "bot" };
  const group = { ...source.threads[0], id: "team", workspaceMode: "isolated" as const, cwd: "/old", team: {
    name: "Team", coordinatorId: "a", memberIds: ["a", "b"], mode: "auto" as const, allowTemporary: false, goal: "", memory: ""
  } };
  const restored = normalizeWorkspaceState({
    projects: [{ ...source, threads: [bot, group] }],
    activeThreadId: bot.id,
    runStateByThread: { [bot.id]: {
      ...defaultWorkspaceState.runStateByThread[bot.id], sessionId: "old",
      transcript: [{ id: "a", text: "preserved" }]
    } },
    taskRunsById: { stale: { id: "stale", threadId: bot.id, status: "queued", prompt: "task", createdAt: 1 } }
  }, defaultWorkspaceState);
  expect(restored.activeThreadId).toBe(bot.id);
  expect(restored.chats?.map(chat => chat.projectId)).toEqual([source.id, undefined]);
  expect(restored.chats?.[1].cwd).toBeUndefined();
  expect(restored.projects[0].threads).toHaveLength(1);
  expect(restored.projects[0].threads[0].id).not.toBe(bot.id);
  expect(restored.taskRunsById.stale.status).toBe("cancelled");
  expect(restored.runStateByThread[bot.id].sessionId).toBeUndefined();
  const again = normalizeWorkspaceState(JSON.parse(JSON.stringify(restored)), defaultWorkspaceState);
  expect(again.chats).toHaveLength(2);
  expect(again.runStateByThread[bot.id].transcript.map(message => message.text)).toEqual(["preserved", expect.any(String)]);
});

it("supports standalone root chats with no projects and preserves valid sessions", () => {
  const thread = defaultWorkspaceState.projects[0].threads[0];
  const restored = normalizeWorkspaceState({
    chats: [thread], projects: [],
    runStateByThread: { [thread.id]: { ...defaultWorkspaceState.runStateByThread[thread.id], sessionId: "current" } }
  }, defaultWorkspaceState);
  expect(restored.projects).toHaveLength(0);
  expect(restored.activeThreadId).toBe(thread.id);
  expect(restored.runStateByThread[thread.id].sessionId).toBe("current");
});

it("does not ask to repeat a completed turn interrupted only during local Git inspection",()=>{
  const id="thread-default";
  const state=normalizeWorkspaceState({...defaultWorkspaceState,
    runStateByThread:{[id]:{...defaultWorkspaceState.runStateByThread[id],status:"complete"}},
    taskRunsById:{a:{id:"a",threadId:id,prompt:"do",status:"running",createdAt:1}}
  },defaultWorkspaceState);
  expect(state.taskRunsById.a.status).toBe("complete");
  expect(state.taskRunsById.a.interrupted).toBeUndefined();
});

it("blocks execution on desktop if the database could still contain the old queue",async()=>{
  const previous=window.__TAURI_INTERNALS__;
  window.__TAURI_INTERNALS__={};
  try {
    invokeMock.mockRejectedValueOnce(Error("disk full"));
    await expect(persistWorkspaceState(defaultWorkspaceState)).rejects.toThrow("无法保存任务进度");
  } finally {window.__TAURI_INTERNALS__=previous;}
});

it("keeps thread activity times and sub-agent labels across a restart", () => {
  const thread = { id: "t", title: "会话", age: "刚刚", status: "idle" as const, updatedAt: 1234 };
  const defaults = { projects: [{ id: "p", name: "P", threads: [thread] }], activeThreadId: "t", runStateByThread: {}, taskRunsById: {} } as unknown as WorkspaceState;
  const state = normalizeWorkspaceState({ ...defaults, runStateByThread: {
    t: { transcript: [{ id: "m", text: "子过程", author: "子 Agent", subagent: true }], events: [], changedFiles: [], status: "idle" }
  } } as unknown as Partial<WorkspaceState>, defaults);
  expect(state.projects[0].threads[0].updatedAt).toBe(1234);
  expect(state.runStateByThread.t.transcript[0].subagent).toBe(true);
});
