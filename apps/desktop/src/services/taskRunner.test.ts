import { beforeEach, describe, expect, it, vi } from "vitest";
import { runTask, type TaskRunnerDeps } from "./taskRunner";
import { createStreamControl } from "../utils/streamControl";
import { defaultRunSettings, initialRunState } from "../constants";
import type { RunSettings, TaskRun, ThreadItem, WorkspaceState } from "../types/app";
import type { AgentClient, AgentEvent, AgentSubmitRequest } from "./agentClient";
import { legacyKey } from "../utils/botStore";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined) }));

type Recorded = { request: AgentSubmitRequest };

/**
 * A fake Claude client whose per-call response is picked by the test, and whose calls are
 * recorded so a test can assert exactly what was actually sent to the engine (e.g. whether
 * `sessionId` was included) — not what the caller merely intended to send.
 */
function fakeClient(respond: (request: AgentSubmitRequest, callIndex: number) => AgentEvent[]): { client: AgentClient; calls: Recorded[] } {
  const calls: Recorded[] = [];
  return {
    calls,
    client: {
      async *submit(request) {
        calls.push({ request });
        for (const event of respond(request, calls.length - 1)) yield event;
      }
    }
  };
}

type HarnessOptions = { settings?: RunSettings; taskRunDefaults?: Partial<TaskRun> };

function harness(thread: ThreadItem, client: AgentClient, project: { id: string; name: string; path: string } | undefined, options: HarnessOptions = {}) {
  let state: WorkspaceState = {
    projects: project ? [{ ...project, threads: [thread] }] : [],
    chats: project ? [] : [thread],
    activeThreadId: thread.id,
    runStateByThread: {},
    taskRunsById: {}
  };
  const streamControl = createStreamControl();
  const deps: TaskRunnerDeps = {
    workspaceStateRef: { get current() { return state; } },
    runSettingsRef: { current: options.settings ?? defaultRunSettings },
    streamControlRef: { current: streamControl },
    clientRef: { current: client },
    codexRef: { current: client },
    agyRef: { current: client },
    plans: { current: new Map() },
    liveRequests: { current: new Map() },
    lastEventAt: { current: new Map() },
    emptyRunState: initialRunState,
    setWorkspaceState: updater => {
      state = typeof updater === "function" ? (updater as (c: WorkspaceState) => WorkspaceState)(state) : updater;
    },
    setStreamPhaseByThread: () => {},
    setProgress: () => {},
    updateRunStateFor: (threadId, updater) => {
      state = { ...state, runStateByThread: { ...state.runStateByThread,
        [threadId]: updater(state.runStateByThread[threadId] ?? initialRunState) } };
    },
    waitForTaskSave: async () => {},
    onSettled: () => {}
  };
  async function run(prompt: string, overrides: Partial<TaskRun> = {}) {
    const id = `run-${Math.random().toString(16).slice(2)}`;
    const taskRun: TaskRun = {
      id, threadId: thread.id, prompt, status: "queued", createdAt: Date.now(),
      cwd: project?.path,
      ...options.taskRunDefaults, ...overrides
    };
    state = { ...state, taskRunsById: { ...state.taskRunsById, [id]: taskRun } };
    await runTask(deps, id);
    return state.runStateByThread[thread.id]?.lastRun;
  }
  return { run, getState: () => state };
}

const chatThread: ThreadItem = { id: "chat-1", title: "聊天", age: "刚刚", status: "active" };

beforeEach(() => {
  localStorage.clear();
});

describe("runTask 的失败轮次（不得沿用上一轮的 lastRun）", () => {
  it("在收到任何 session_start 之前就失败的这一轮，tokens 不是上一轮的值", async () => {
    let call = 0;
    const client: AgentClient = {
      async *submit() {
        call++;
        if (call === 1) {
          yield { type: "session_start", sessionId: "s1" };
          yield { type: "result", subtype: "success", result: "好的", modelUsage: { "claude-opus": { inputTokens: 500, outputTokens: 0 } } };
          return;
        }
        throw new Error("连接失败");
      }
    };
    const { run } = harness(chatThread, client, undefined);
    const first = await run("第一轮");
    expect(first?.tokens).toBe(500);
    const second = await run("第二轮（连接前失败）");
    expect(second?.tokens).toBeUndefined();
  });

  it("在收到任何 session_start 之前就失败的这一轮，files 不是更早一轮遗留的 changedFiles 数量", async () => {
    let call = 0;
    const client: AgentClient = {
      async *submit() {
        call++;
        if (call <= 2) {
          yield { type: "session_start", sessionId: `s${call}` };
          yield { type: "result", subtype: "success", result: "好的" };
          return;
        }
        throw new Error("连接失败");
      }
    };
    const invoke = (await import("@tauri-apps/api/core")).invoke as unknown as ReturnType<typeof import("vitest").vi.fn>;
    invoke.mockImplementation(async (command: string) => {
      if (command === "load_git_diff_summary") return [{ path: "a.ts", plus: 1, minus: 0 }];
      return undefined;
    });
    const projectThread: ThreadItem = { id: "proj-files-1", title: "项目", age: "刚刚", status: "active", workspaceMode: "isolated" };
    const { run } = harness(projectThread, client, { id: "p1", name: "P", path: "/tmp" });
    await run("第一轮");
    // By design, a successful turn's own `lastRun.files` reflects the diff loaded *before* it (it
    // loads its own diff only after settling) — so the second turn's lastRun now shows the first
    // turn's file count. That's the legitimate baseline this test's third turn must not inherit.
    const second = await run("第二轮");
    expect(second?.files).toBe(1);
    const third = await run("第三轮（连接前失败）");
    expect(third?.files).toBe(0);
  });
});

describe("runTask 的用量统计（经由真实的 claudeTurnTokens 调用路径）", () => {
  it("无项目对话（chatOnly）连续两轮：每轮都是全新引擎会话，各自按累计值全额计入，不与上一轮相减", async () => {
    let call = 0;
    const { client } = fakeClient(() => {
      call++;
      const total = call === 1 ? 1000 : 1200;
      return [
        { type: "session_start", sessionId: `session-${call}` },
        { type: "result", subtype: "success", result: "好的", modelUsage: { "claude-opus": { inputTokens: total, outputTokens: 0 } } }
      ];
    });
    const { run } = harness(chatThread, client, undefined);
    expect((await run("第一轮"))?.tokens).toBe(1000);
    expect((await run("第二轮"))?.tokens).toBe(1200);
  });

  it("带策略（policy）的 Bot：请求不带 sessionId，因此也按全新会话计入，而不是与无关的旧快照相减", async () => {
    localStorage.setItem(legacyKey, JSON.stringify([
      { id: "bot-policy-1", name: "策略 Bot", instructions: "x", memory: "", policy: { access: "plan" } }
    ]));
    let call = 0;
    const { client, calls } = fakeClient(() => {
      call++;
      const total = call === 1 ? 500 : 900;
      return [
        { type: "session_start", sessionId: `policy-session-${call}` },
        { type: "result", subtype: "success", result: "好的", modelUsage: { "claude-opus": { inputTokens: total, outputTokens: 0 } } }
      ];
    });
    const projectThread: ThreadItem = { id: "proj-thread-1", title: "项目对话", age: "刚刚", status: "active", botId: "bot-policy-1" };
    const { run } = harness(projectThread, client, { id: "p1", name: "P", path: "/tmp" }, { taskRunDefaults: { botId: "bot-policy-1" } });
    // The thread already carries a sessionId on record (as a continuing conversation normally
    // would) — a policy bot's request still forces it out, so this run is actually fresh.
    const first = await run("第一轮", { sessionId: "pre-existing-session" });
    expect(calls[0].request.sessionId).toBeUndefined();
    expect(first?.tokens).toBe(500);
    expect((await run("第二轮", { sessionId: "pre-existing-session" }))?.tokens).toBe(900);
  });

  it("重置上下文后再发（无 sessionId 的全新请求）：按全新会话计入，不与重置前的旧快照相减", async () => {
    let call = 0;
    const { client } = fakeClient(() => {
      call++;
      const total = call === 1 ? 2000 : 300;
      return [
        { type: "session_start", sessionId: `reset-session-${call}` },
        { type: "result", subtype: "success", result: "好的", modelUsage: { "claude-opus": { inputTokens: total, outputTokens: 0 } } }
      ];
    });
    const { run } = harness(chatThread, client, undefined);
    expect((await run("第一轮"))?.tokens).toBe(2000);
    // After a context reset, the next submission carries no sessionId — same shape as any other fresh request.
    expect((await run("重置后的新问题", { sessionId: undefined }))?.tokens).toBe(300);
  });

  it("正常恢复会话（带 sessionId 续聊）：按累计值与上一轮的快照相减，得到本轮实际消耗", async () => {
    let call = 0;
    const { client } = fakeClient(() => {
      call++;
      const total = call === 1 ? 400 : 650;
      return [
        { type: "session_start", sessionId: "resumed-session" },
        { type: "result", subtype: "success", result: "好的", modelUsage: { "claude-opus": { inputTokens: total, outputTokens: 0 } } }
      ];
    });
    const projectThread: ThreadItem = { id: "resumable-1", title: "续聊", age: "刚刚", status: "active" };
    const { run } = harness(projectThread, client, { id: "p1", name: "P", path: "/tmp" });
    const first = await run("第一轮");
    expect(first?.tokens).toBe(400);
    const second = await run("第二轮（续聊）", { sessionId: "resumed-session" });
    expect(second?.tokens).toBe(250);
  });

  it("备用配置（provider 故障转移）：切到备用配置的那一轮永远是全新会话，不沿用主配置的旧快照", async () => {
    const settings: RunSettings = {
      ...defaultRunSettings,
      activeModelProfileId: "primary",
      modelProfiles: [
        { id: "primary", name: "主配置", model: "primary-model", fallbackModel: "", baseUrl: "", apiKey: "", failoverId: "backup" },
        { id: "backup", name: "备用配置", model: "backup-model", fallbackModel: "", baseUrl: "https://backup.example.com", apiKey: "backup-key" }
      ]
    };
    // The thread already has a known (pre-existing) session on record, with a leftover snapshot
    // under that same key — the backup call must never be diffed against it; it is always fresh.
    localStorage.setItem("am.usageTokenSnapshots", JSON.stringify({ "claude:pre-existing-session": 5000 }));
    let call = 0;
    const { client } = fakeClient((request) => {
      call++;
      if (call === 1) {
        // Primary fails before producing any content, so withBackup swaps to the backup profile.
        return [{ type: "error", message: "认证失败" }];
      }
      expect(request.sessionId).toBeUndefined();
      return [
        { type: "session_start", sessionId: "backup-session-1" },
        { type: "result", subtype: "success", result: "好的", modelUsage: { "claude-opus": { inputTokens: 800, outputTokens: 0 } } }
      ];
    });
    const projectThread: ThreadItem = { id: "backup-thread-1", title: "故障转移", age: "刚刚", status: "active" };
    const { run } = harness(projectThread, client, { id: "p1", name: "P", path: "/tmp" }, { settings });
    const outcome = await run("触发故障转移", { sessionId: "pre-existing-session" });
    expect(outcome?.tokens).toBe(800);
  });

  it("全新会话内一次 query 产生两个 result：第二个按累计值与第一个相减，而不是把两个累计值相加", async () => {
    const { client } = fakeClient(() => [
      { type: "session_start", sessionId: "session-1" },
      { type: "result", subtype: "success", result: "中间进展", modelUsage: { "claude-opus": { inputTokens: 1000, outputTokens: 0 } } },
      { type: "result", subtype: "success", result: "最终完成", modelUsage: { "claude-opus": { inputTokens: 1500, outputTokens: 0 } } }
    ]);
    const { run } = harness(chatThread, client, undefined);
    expect((await run("第一轮，期间补充了一条消息"))?.tokens).toBe(1500);
  });

  it("续聊会话内一次 query 产生两个 result：两段都按与各自上一个快照相减累加，不重复计入第一段", async () => {
    let call = 0;
    const { client } = fakeClient(() => {
      call++;
      if (call === 1) {
        return [
          { type: "session_start", sessionId: "resumed-session-2" },
          { type: "result", subtype: "success", result: "好的", modelUsage: { "claude-opus": { inputTokens: 400, outputTokens: 0 } } }
        ];
      }
      return [
        { type: "session_start", sessionId: "resumed-session-2" },
        { type: "result", subtype: "success", result: "中间进展", modelUsage: { "claude-opus": { inputTokens: 650, outputTokens: 0 } } },
        { type: "result", subtype: "success", result: "最终完成", modelUsage: { "claude-opus": { inputTokens: 900, outputTokens: 0 } } }
      ];
    });
    const projectThread: ThreadItem = { id: "resumable-2", title: "续聊两段", age: "刚刚", status: "active" };
    const { run } = harness(projectThread, client, { id: "p1", name: "P", path: "/tmp" });
    const first = await run("第一轮");
    expect(first?.tokens).toBe(400);
    const second = await run("第二轮（续聊，期间补充了一条消息）", { sessionId: "resumed-session-2" });
    expect(second?.tokens).toBe(500);
  });

  it("Codex 续聊时旧会话找不到、引擎自动新开会话：按全新会话计入返回的累计值，而不是当作未知", async () => {
    const { client } = fakeClient(() => [
      { type: "session_start", sessionId: "codex-new-session" },
      { type: "result", subtype: "success", result: "好的", sessionId: "codex-new-session", usage: { input_tokens: 700, output_tokens: 0 } }
    ]);
    const codexThread: ThreadItem = { id: "codex-thread-1", title: "Codex 续聊", age: "刚刚", status: "active", runtime: "codex" };
    const { run } = harness(codexThread, client, { id: "p1", name: "P", path: "/tmp" });
    const outcome = await run("继续任务", { sessionId: "codex-old-session-now-gone" });
    expect(outcome?.tokens).toBe(700);
  });
});

it.each([true, false])("isolates the research bot with web opt-in %s", async publicWeb => {
  const botId = "research-web";
  localStorage.setItem(legacyKey, JSON.stringify([{id:botId,name:"投资研究员",instructions:"研究股票、期货、债券",memory:"",noTools:true,policy:{publicWeb}}]));
  const { client, calls } = fakeClient(() => [{type:"result",subtype:"success",result:"好"}]);
  const { run } = harness({id:"research",title:"投资研究员",age:"",status:"active",botId},client,undefined,
    {taskRunDefaults:{botId}});
  await run("查询公开公告");
  const request = calls[0]!.request;
  expect(request.tools).toEqual([]);
  expect(request.cwd).toBeUndefined();
  expect(request.mcpServers).toEqual({});
  expect(request.publicWebTools).toEqual(publicWeb ? ["WebSearch","WebFetch"] : undefined);
  expect(request.systemPrompt).toContain(publicWeb ? "公开资料研究模式" : "仅对话模式");
  expect(request.systemPrompt).toContain("研究股票、期货、债券");
});
