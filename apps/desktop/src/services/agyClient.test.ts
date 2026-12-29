import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent } from "./agentClient";
import { createAgyClient } from "./agyClient";

async function collect(stream: AsyncIterable<AgentEvent>) {
  const events: AgentEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

const HOLD = Symbol("hold");

/** A fake `agy acp` process: answers JSON-RPC requests sent via `agy_send` and lets a test
 * push `session/update` notifications or server requests via `line()`. */
function harness() {
  let generation = 1;
  let emit: ((payload: { generation: number; line?: string; exit?: string }) => void) | undefined;
  const sent: Record<string, unknown>[] = [];
  const responders = new Map<string, (msg: Record<string, unknown>) => unknown>();

  const listen = vi.fn(async (_channel: string, handler: (event: { payload: unknown }) => void) => {
    emit = payload => handler({ payload });
    return vi.fn();
  });

  const invoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
    if (command === "agy_start") return generation;
    if (command === "agy_stop") return undefined;
    if (command === "agy_send") {
      const message = JSON.parse(args!.line as string) as Record<string, unknown>;
      sent.push(message);
      if (typeof message.id !== "undefined" && typeof message.method === "string") {
        const responder = responders.get(message.method as string);
        const outcome = responder ? responder(message) : undefined;
        if (outcome !== undefined && outcome !== HOLD) {
          queueMicrotask(() => line({ id: message.id, ...(outcome as object) }));
        }
      }
      return undefined;
    }
    throw new Error(`unexpected invoke: ${command}`);
  });

  function respond(method: string, result: unknown) {
    responders.set(method, () => ({ result }));
  }
  function fail(method: string, message: string, code?: number) {
    responders.set(method, () => ({ error: { message, ...(code !== undefined ? { code } : {}) } }));
  }
  function hold(method: string) {
    responders.set(method, () => HOLD);
  }
  function line(message: unknown) {
    emit?.({ generation, line: JSON.stringify(message) });
  }
  function exit(text: string) {
    emit?.({ generation, exit: text });
  }
  function sentCalls(method: string) {
    return sent.filter(message => message.method === method);
  }
  function lastSent(method: string) {
    return sentCalls(method).at(-1)!;
  }

  respond("initialize", {});
  respond("session/new", { sessionId: "s1", models: { availableModels: [{ modelId: "example-model-high", name: "Example" }] } });
  respond("session/set_mode", {});

  return { invoke, listen, sent, sentCalls, lastSent, respond, fail, hold, line, exit, setGeneration: (g: number) => { generation = g; } };
}

/** A deterministic timer the test drives explicitly, instead of waiting on the real clock. */
function fakeTimers() {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const set = ((fn: () => void, ms?: number) => {
    const id = nextId++;
    timers.set(id, { at: now + (ms ?? 0), fn });
    return id as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;
  const clear = ((id: unknown) => { if (typeof id === "number") timers.delete(id); }) as typeof clearTimeout;
  async function advance(ms: number) {
    now += ms;
    for (const [id, timer] of [...timers]) {
      if (timer.at <= now) {
        timers.delete(id);
        timer.fn();
      }
    }
    await flushMicrotasks();
  }
  return { setTimeout: set, clearTimeout: clear, advance };
}

/** Drains enough microtask ticks for a chain of `await`s across several promises to settle. */
async function flushMicrotasks() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

function client(h: ReturnType<typeof harness>, timers?: ReturnType<typeof fakeTimers>) {
  return createAgyClient({ invoke: h.invoke as never, listen: h.listen as never, ...(timers ? { setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout } : {}) });
}

const nonPlanInstructions = "当前不是计划模式。之前如有只读限制，现已失效；可以按当前权限设置修改文件和运行命令。";
const base = { threadId: "t1", cwd: "/project", prompt: "你好" };

describe("Antigravity (agy) client", () => {
  let h: ReturnType<typeof harness>;
  beforeEach(() => { h = harness(); });

  it("runs a first turn: starts the process, opens a session, prompts, and reports the result", async () => {
    const events = collect(client(h).submit({ ...base, id: "run-1" }));
    await vi.waitFor(() => expect(h.sentCalls("session/prompt")).toHaveLength(1));
    h.line({ id: h.lastSent("session/prompt").id, result: { stopReason: "end_turn", usage: { inputTokens: 1 } } });

    expect(await events).toEqual([
      { type: "session_start", sessionId: "s1" },
      { type: "result", subtype: "success", usage: { inputTokens: 1 } }
    ]);
    expect(h.invoke.mock.calls[0]).toEqual(["agy_start"]);
    expect(h.lastSent("session/new")).toMatchObject({ params: { cwd: "/project" } });
  });

  it("streams tool updates live while the turn runs", async () => {
    const events = collect(client(h).submit({ ...base, id: "run-1" }));
    await vi.waitFor(() => expect(h.sentCalls("session/prompt")).toHaveLength(1));
    h.line({ method: "session/update", params: { sessionId: "s1", update: { sessionUpdate: "tool_call", toolCallId: "c1", kind: "execute", rawInput: { CommandLine: "ls" } } } });
    h.line({ method: "session/update", params: { sessionId: "s1", update: { sessionUpdate: "tool_call_update", toolCallId: "c1", status: "completed", rawOutput: "a.txt" } } });
    h.line({ id: h.lastSent("session/prompt").id, result: { stopReason: "end_turn" } });

    expect(await events).toEqual([
      { type: "session_start", sessionId: "s1" },
      { type: "tool_start", toolUseId: "c1", name: "Bash", input: { command: "ls" } },
      { type: "tool_stop", toolUseId: "c1", content: "a.txt" },
      { type: "result", subtype: "success" }
    ]);
  });

  it("reuses the open session on the next turn without re-opening or resuming it", async () => {
    const c = client(h);
    const first = collect(c.submit({ ...base, id: "run-1" }));
    await vi.waitFor(() => expect(h.sentCalls("session/prompt")).toHaveLength(1));
    h.line({ id: h.lastSent("session/prompt").id, result: { stopReason: "end_turn" } });
    await first;

    const second = collect(c.submit({ ...base, id: "run-2", sessionId: "s1" }));
    await vi.waitFor(() => expect(h.sentCalls("session/prompt")).toHaveLength(2));
    h.line({ id: h.lastSent("session/prompt").id, result: { stopReason: "end_turn" } });
    await second;

    expect(h.sentCalls("session/new")).toHaveLength(1);
    expect(h.sentCalls("session/resume")).toHaveLength(0);
  });

  it("resumes a session id left over from a previous process, on a fresh client", async () => {
    h.respond("session/resume", { sessionId: "old-1", models: { availableModels: [{ modelId: "m1", name: "M1" }] } });
    const events = collect(client(h).submit({ ...base, id: "run-1", sessionId: "old-1" }));
    await vi.waitFor(() => expect(h.sentCalls("session/prompt")).toHaveLength(1));
    h.line({ id: h.lastSent("session/prompt").id, result: { stopReason: "end_turn" } });

    const resolved = await events;
    expect(h.sentCalls("session/new")).toHaveLength(0);
    expect(h.lastSent("session/resume")).toMatchObject({ params: { sessionId: "old-1", cwd: "/project" } });
    expect(resolved[0]).toEqual({ type: "session_start", sessionId: "old-1" });
  });

  it("starts a new session, and says so, when the saved one is gone", async () => {
    h.fail("session/resume", "thread/resume failed: Failed to read session old-1");
    const events = collect(client(h).submit({ ...base, id: "run-1", sessionId: "old-1" }));
    await vi.waitFor(() => expect(h.sentCalls("session/prompt")).toHaveLength(1));
    h.line({ id: h.lastSent("session/prompt").id, result: { stopReason: "end_turn" } });

    const resolved = await events;
    expect(h.sentCalls("session/new")).toHaveLength(1);
    expect(resolved.some(event => event.type === "error")).toBe(false);
    expect(resolved).toContainEqual(expect.objectContaining({ type: "text_delta", text: expect.stringContaining("找不到") }));
    expect(resolved).toContainEqual(expect.objectContaining({ type: "session_start", sessionId: "s1" }));
  });

  it("retries once when the first session has no models, then succeeds", async () => {
    let newSessionCalls = 0;
    h.respond("session/new", {});
    const original = h.invoke.getMockImplementation()!;
    h.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === "agy_send") {
        const message = JSON.parse(args!.line as string) as Record<string, unknown>;
        if (message.method === "session/new") {
          newSessionCalls++;
          const result = newSessionCalls === 1 ? { sessionId: "s1" } : { sessionId: "s1", models: { availableModels: [{ modelId: "m1", name: "M1" }] } };
          queueMicrotask(() => h.line({ id: message.id, result }));
          return undefined;
        }
      }
      return original(command, args);
    });

    const timers = fakeTimers();
    const events = collect(client(h, timers).submit({ ...base, id: "run-1" }));
    await vi.waitFor(() => expect(newSessionCalls).toBe(1));
    await timers.advance(5_000);
    await vi.waitFor(() => expect(newSessionCalls).toBe(2));
    await vi.waitFor(() => expect(h.sentCalls("session/prompt")).toHaveLength(1));
    h.line({ id: h.lastSent("session/prompt").id, result: { stopReason: "end_turn" } });

    expect((await events).some(event => event.type === "error")).toBe(false);
  });

  it("reports an error after five attempts all come back without models", async () => {
    h.respond("session/new", { sessionId: "s1" }); // never includes models
    const timers = fakeTimers();
    const result = collect(client(h, timers).submit({ ...base, id: "run-1" }));
    await vi.waitFor(() => expect(h.sentCalls("session/new")).toHaveLength(1));
    await timers.advance(5_000);
    await vi.waitFor(() => expect(h.sentCalls("session/new")).toHaveLength(2));
    await timers.advance(5_000);
    await vi.waitFor(() => expect(h.sentCalls("session/new")).toHaveLength(3));

    await timers.advance(5_000);
    expect(h.sentCalls("session/new")).toHaveLength(4);
    await timers.advance(5_000);
    expect(h.sentCalls("session/new")).toHaveLength(5);
    expect(await result).toEqual([{ type: "error", message: expect.stringContaining("没有返回可用模型") }]);
  });

  it.each([
    ["default", "default", "ask"],
    ["acceptEdits", "accept-edits", "ask"],
    ["auto", "auto", "ask"],
    ["dontAsk", "default", "deny"],
    ["bypassPermissions", "auto", "allow"]
  ] as const)("maps permission mode %s to agy mode %s and auto-decides %s", async (mode, agyMode, decision) => {
    const events = collect(client(h).submit({ ...base, id: "run-1", permissionMode: mode }));
    await vi.waitFor(() => expect(h.sentCalls("session/prompt")).toHaveLength(1));
    expect(h.lastSent("session/set_mode")).toMatchObject({ params: { modeId: agyMode } });

    const requestId = 99;
    h.line({
      id: requestId, method: "session/request_permission",
      params: { sessionId: "s1", toolCall: { kind: "execute" }, options: [{ optionId: "allow", kind: "allow_once" }, { optionId: "deny", kind: "reject_once" }] }
    });
    await flushMicrotasks();

    const reply = h.sent.find(m => m.id === requestId) as { result?: { outcome: { optionId?: string } } } | undefined;
    if (decision === "ask") {
      expect(reply).toBeUndefined();
    } else {
      expect(reply?.result?.outcome.optionId).toBe(decision === "allow" ? "allow" : "deny");
    }
    h.respond("session/prompt", done);
    h.line({ id: h.lastSent("session/prompt").id, result: { stopReason: "cancelled" } });
    await events;
  });

  it.each([
    ["ls -la", "allow"],
    ["find . -name '*.ts'", "allow"],
    ["rm a.txt", "ask"],
    ["git push origin main", "ask"],
    ["ls && rm a.txt", "ask"],
    ["find . -delete", "ask"],
    [undefined, "ask"],
    ["   ", "ask"]
  ] as const)("acceptEdits handles execute command %s with %s", async (command, decision) => {
    const events = collect(client(h).submit({ ...base, permissionMode: "acceptEdits" }));
    await flushMicrotasks();
    h.line({ id: 99, method: "session/request_permission", params: {
      sessionId: "s1", toolCall: { kind: "execute", title: "ls", rawInput: { CommandLine: command } },
      options: [{ kind: "allow_always", optionId: "always" }, { kind: "allow_once", optionId: "once" }]
    } });
    const reply = h.sent.find(m => m.id === 99);
    finish();
    const approvals = (await events).filter(event => event.type === "approval_request");
    if (decision === "allow") {
      expect(reply).toMatchObject({ result: { outcome: { outcome: "selected", optionId: "once" } } });
      expect(approvals).toHaveLength(0);
    } else {
      expect(reply).toBeUndefined();
      expect(approvals).toMatchObject([{ toolName: "Bash" }]);
      const reason = command?.includes("push") ? "会推送或发布到外部" : command?.trim() ? "会删除文件" : undefined;
      expect(approvals[0]).toEqual(reason ? expect.objectContaining({ details: { decisionReason: reason } }) : expect.not.objectContaining({ details: expect.anything() }));
    }
  });

  it("never grants persistent execution permission for an ordinary command", async () => {
    const events = collect(client(h).submit({ ...base, permissionMode: "acceptEdits" }));
    await flushMicrotasks();
    h.line({ id: 99, method: "session/request_permission", params: {
      sessionId: "s1", toolCall: { kind: "execute", rawInput: { CommandLine: "ls" } },
      options: [{ kind: "allow_always", optionId: "always" }]
    } });
    finish();
    expect(await events).toContainEqual(expect.objectContaining({ type: "approval_request" }));
    expect(h.sent.find(m => m.id === 99)).toBeUndefined();
  });

  it("plan mode auto-rejects edit/execute kinds but asks for others", async () => {
    const events = collect(client(h).submit({ ...base, id: "run-1", permissionMode: "plan" }));
    await vi.waitFor(() => expect(h.sentCalls("session/prompt")).toHaveLength(1));

    h.line({ id: 101, method: "session/request_permission", params: { sessionId: "s1", toolCall: { kind: "execute" }, options: [{ optionId: "deny", kind: "reject_once" }] } });
    await flushMicrotasks();
    expect((h.sent.find(m => m.id === 101) as { result: { outcome: { optionId: string } } } | undefined)?.result.outcome.optionId).toBe("deny");

    h.line({ id: 102, method: "session/request_permission", params: { sessionId: "s1", toolCall: { kind: "read" }, options: [] } });
    await flushMicrotasks();
    expect(h.sent.find(m => m.id === 102)).toBeUndefined();

    h.respond("session/prompt", done);
    h.line({ id: h.lastSent("session/prompt").id, result: { stopReason: "cancelled" } });
    await events;
  });

  it("surfaces an approval request to the UI and honors an explicit allow", async () => {
    const c = client(h);
    // Driven with the iterator's own next(), not `for await...of` — breaking out of that loop
    // would call the generator's return() and tear the run down before we're done with it.
    const iterator = c.submit({ ...base, id: "run-1" })[Symbol.asyncIterator]();
    const seen: AgentEvent[] = [];
    const pump = (async () => {
      for (;;) {
        const { value, done } = await iterator.next();
        if (done) return;
        seen.push(value);
        if (value.type === "approval_request") return;
      }
    })();
    await vi.waitFor(() => expect(h.sentCalls("session/prompt")).toHaveLength(1));

    h.line({
      id: 7, method: "session/request_permission",
      params: { sessionId: "s1", toolCall: { kind: "edit", title: "Edit a.txt", rawInput: { Path: "/a.txt", Content: "hi" } }, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "deny", name: "Deny", kind: "reject_once" }] }
    });
    await pump;

    const approval = seen.find(event => event.type === "approval_request") as Extract<AgentEvent, { type: "approval_request" }>;
    expect(approval).toMatchObject({ approvalId: "agy:1:7", toolName: "Edit", input: { file_path: "/a.txt", new_string: "hi" } });

    await c.approve?.({ type: "approval_decision", approvalId: approval.approvalId, behavior: "allow" });
    const reply = h.sent.find(m => m.id === 7) as { jsonrpc?: string; result: { outcome: { optionId: string } } };
    expect(reply.jsonrpc).toBe("2.0");
    expect(reply.result.outcome.optionId).toBe("allow");

    h.line({ id: h.lastSent("session/prompt").id, result: { stopReason: "end_turn" } });
    const rest = await iterator.next();
    expect(rest).toEqual({ value: { type: "result", subtype: "success" }, done: false });
  });

  it("cancels pending approvals with a cancelled outcome, then stops the run without a further result", async () => {
    const c = client(h);
    const events = collect(c.submit({ ...base, id: "run-1" }));
    await vi.waitFor(() => expect(h.sentCalls("session/prompt")).toHaveLength(1));
    h.line({ id: 7, method: "session/request_permission", params: { sessionId: "s1", toolCall: { kind: "edit" }, options: [{ optionId: "allow", kind: "allow_once" }] } });
    // The approval request was already surfaced before cancelling, so it's part of the output;
    // cancelling only stops anything further (no result/error) and resolves the pending approval.
    await flushMicrotasks();

    await c.cancelRun?.("run-1");
    expect(await events).toEqual([
      { type: "session_start", sessionId: "s1" },
      expect.objectContaining({ type: "approval_request", approvalId: "agy:1:7" })
    ]);
    const reply = h.sent.find(m => m.id === 7) as { result: { outcome: { outcome: string } } };
    expect(reply.result.outcome.outcome).toBe("cancelled");
    expect(h.sentCalls("session/cancel")).toHaveLength(1);
  });

  it("stops silently when cancelled while still starting up", async () => {
    h.hold("session/new");
    const c = client(h);
    const events = collect(c.submit({ ...base, id: "run-1" }));
    await vi.waitFor(() => expect(h.sentCalls("session/new")).toHaveLength(1));
    await c.cancelRun?.("run-1");
    expect(await events).toEqual([]);
    expect(h.sentCalls("session/prompt")).toHaveLength(0);
  });

  it("keeps two parallel conversations isolated from one another", async () => {
    h.respond("session/new", { sessionId: "s1", models: { availableModels: [{ modelId: "m", name: "M" }] } });
    const c = client(h);
    const a = collect(c.submit({ threadId: "ta", cwd: "/a", prompt: "A", id: "run-a" }));
    await vi.waitFor(() => expect(h.sentCalls("session/new")).toHaveLength(1));
    h.respond("session/new", { sessionId: "s2", models: { availableModels: [{ modelId: "m", name: "M" }] } });
    const b = collect(c.submit({ threadId: "tb", cwd: "/b", prompt: "B", id: "run-b" }));
    await vi.waitFor(() => expect(h.sentCalls("session/new")).toHaveLength(2));
    await vi.waitFor(() => expect(h.sentCalls("session/prompt")).toHaveLength(2));

    const promptA = h.sentCalls("session/prompt").find(m => (m.params as { sessionId: string }).sessionId === "s1")!;
    const promptB = h.sentCalls("session/prompt").find(m => (m.params as { sessionId: string }).sessionId === "s2")!;
    h.line({ method: "session/update", params: { sessionId: "s2", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "来自 B" } } } });
    h.line({ method: "session/update", params: { sessionId: "s1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "来自 A" } } } });
    h.line({ id: promptB.id, result: { stopReason: "end_turn" } });
    h.line({ id: promptA.id, result: { stopReason: "end_turn" } });

    const [eventsA, eventsB] = await Promise.all([a, b]);
    expect(eventsA).toEqual([
      { type: "session_start", sessionId: "s1" }, { type: "text_delta", text: "来自 A" }, { type: "result", subtype: "success" }
    ]);
    expect(eventsB).toEqual([
      { type: "session_start", sessionId: "s2" }, { type: "text_delta", text: "来自 B" }, { type: "result", subtype: "success" }
    ]);
  });

  it("fails the active run when the process exits mid-turn, then recovers cleanly on the next turn", async () => {
    const c = client(h);
    const first = collect(c.submit({ ...base, id: "run-1" }));
    await vi.waitFor(() => expect(h.sentCalls("session/prompt")).toHaveLength(1));
    h.exit("agy crashed: segfault");
    expect(await first).toEqual([
      { type: "session_start", sessionId: "s1" },
      { type: "error", message: expect.stringContaining("segfault") }
    ]);

    h.setGeneration(2);
    const second = collect(c.submit({ ...base, id: "run-2" }));
    await vi.waitFor(() => expect(h.sentCalls("session/new")).toHaveLength(2));
    h.line({ id: h.lastSent("session/prompt").id, result: { stopReason: "end_turn" } });
    expect((await second).some(e => e.type === "error")).toBe(false);
  });

  it("keeps the shared process for an hour of idle time, then stops it", async () => {
    const timers = fakeTimers();
    const c = client(h, timers);
    const events = collect(c.submit({ ...base, id: "run-1" }));
    await vi.waitFor(() => expect(h.sentCalls("session/prompt")).toHaveLength(1));
    h.line({ id: h.lastSent("session/prompt").id, result: { stopReason: "end_turn" } });
    await events;

    await timers.advance(59 * 60_000);
    expect(h.invoke).not.toHaveBeenCalledWith("agy_stop", { generation: 1 });
    await timers.advance(60_000);
    expect(h.invoke).toHaveBeenCalledWith("agy_stop", { generation: 1 });
  });

  it("prepares the process once, with a session it closes again, and stops it when unused", async () => {
    h.respond("session/close", {});
    const timers = fakeTimers();
    const c = client(h, timers);
    await Promise.all([c.prepare!("/project"), c.prepare!("/project")]);
    await c.prepare!("/other");
    expect(h.sent.map(m => m.method)).toEqual(["initialize", "session/new", "session/close"]);
    await timers.advance(60 * 60_000);
    expect(h.invoke).toHaveBeenCalledWith("agy_stop", { generation: 1 });
    h.setGeneration(2);
    await c.prepare!("/project");
    expect(h.sentCalls("session/new")).toHaveLength(2);
  });

  it("waits for a head start under way instead of opening a second session beside it, and can be stopped meanwhile", async () => {
    h.hold("session/new");
    h.respond("session/close", {});
    h.respond("session/prompt", done);
    const c = client(h);
    const preparing = c.prepare!("/project");
    await flushMicrotasks();
    const stopped = collect(c.submit({ ...base, id: "run-1" }));
    const events = collect(c.submit({ ...base, threadId: "t2", id: "run-2" }));
    await flushMicrotasks();
    expect(h.sentCalls("session/new")).toHaveLength(1);
    await c.cancelRun!("run-1");
    expect(await stopped).toEqual([]);
    h.respond("session/new", session);
    h.line({ id: h.lastSent("session/new").id, result: { ...session, sessionId: "head-start" } });
    await preparing;
    expect(await events).toMatchObject([{ type: "session_start", sessionId: "s1" }, { type: "result" }]);
    expect(h.sentCalls("session/new")).toHaveLength(2);
    expect(h.lastSent("session/close")).toMatchObject({ params: { sessionId: "head-start" } });
  });

  it("stays silent when the head start fails and lets the message report the problem", async () => {
    h.fail("session/new", "Please sign in");
    const c = client(h);
    await expect(c.prepare!("/project")).resolves.toBeUndefined();
    expect(await collect(c.submit(base))).toEqual([{ type: "error", message: expect.stringContaining("登录 Google 账号") }]);
  });

  it("times out a control request that never answers", async () => {
    h.hold("session/set_mode");
    const timers = fakeTimers();
    const events = collect(client(h, timers).submit({ ...base, id: "run-1" }));
    await vi.waitFor(() => expect(h.sentCalls("session/set_mode")).toHaveLength(1));
    await timers.advance(15_000);
    expect(await events).toEqual([{ type: "error", message: expect.stringContaining("超时") }]);
  });

  const session = { sessionId: "s1", models: { availableModels: [{ modelId: "default" }], currentModelId: "default" } };
  const done = { stopReason: "end_turn" };
  function update(sessionUpdate: string, fields = {}) {
    h.line({ method: "session/update", params: { sessionId: "s1", update: { sessionUpdate, ...fields } } });
  }
  function permission() {
    h.line({ method: "session/request_permission", id: 99, params: {
      sessionId: "s1", toolCall: { kind: "edit" }, options: [{ kind: "allow_once", optionId: "yes" }]
    } });
  }
  function finish() {
    h.line({ id: h.lastSent("session/prompt").id, result: done });
  }

  it.each([{ cwd: "/other" }, { systemPrompt: "memory" }])("closes then resumes after changing %o", async change => {
    const c = client(h);
    h.respond("session/prompt", done);
    h.respond("session/close", {});
    h.respond("session/resume", session);
    await collect(c.submit(base));
    await collect(c.submit({ ...base, sessionId: "s1", ...change }));
    expect(h.sent.map(m => m.method).filter(m => ["session/new", "session/close", "session/resume"].includes(String(m))))
      .toEqual(["session/new", "session/close", "session/resume"]);
    expect(h.lastSent("session/resume")).toMatchObject({ params: {
      sessionId: "s1", cwd: change.cwd ?? base.cwd,
      _meta: { antigravity: { systemPrompt: { append: change.systemPrompt ? `memory\n\n${nonPlanInstructions}` : nonPlanInstructions } } }
    } });
  });

  it("waits for initialize before either concurrent session opens", async () => {
    h.hold("initialize");
    const c = client(h);
    const a = collect(c.submit({ ...base, id: "a" }));
    await flushMicrotasks();
    const b = collect(c.submit({ ...base, id: "b" }));
    await flushMicrotasks();
    expect(h.sent.map(m => m.method)).toEqual(["initialize"]);
    h.fail("session/new", "offline");
    h.line({ id: h.lastSent("initialize").id, result: {} });
    await Promise.all([a, b]);
    expect(h.sentCalls("session/new")).toHaveLength(2);
  });

  it("suppresses a split executor failure despite session_start and usage, then resumes", async () => {
    const c = client(h);
    const events = collect(c.submit(base));
    await flushMicrotasks();
    update("agent_message_chunk", { content: { text: "  ⚠ failed" } });
    update("usage_update", { used: 1, size: 2 });
    update("agent_message_chunk", { content: { text: " to construct executor: details" } });
    finish();
    expect(await events).toMatchObject([{ type: "session_start" }, { type: "error", message: expect.stringContaining("可用模型") }]);
    h.respond("session/resume", session);
    h.respond("session/prompt", done);
    await collect(c.submit({ ...base, sessionId: "s1" }));
    expect(h.sentCalls("session/resume")).toHaveLength(1);
  });

  it("streams a mismatched executor prefix before the prompt finishes", async () => {
    const stream = client(h).submit(base)[Symbol.asyncIterator]();
    await stream.next();
    update("agent_message_chunk", { content: { text: "⚠ failed" } });
    update("agent_message_chunk", { content: { text: " elsewhere" } });
    expect((await stream.next()).value).toMatchObject({ text: "⚠ failed" });
    expect((await stream.next()).value).toMatchObject({ text: " elsewhere" });
    finish();
    await stream.next();
    await stream.next();
  });

  it("reuses a session stopped during its first prompt", async () => {
    const c = client(h);
    const first = collect(c.submit(base));
    await flushMicrotasks();
    await c.cancel!(base.threadId);
    await first;
    finish();
    h.respond("session/prompt", done);
    h.respond("session/resume", session);
    await collect(c.submit({ ...base, sessionId: "s1" }));
    expect(h.sentCalls("session/resume")).toHaveLength(0);
    expect(h.sentCalls("session/prompt")).toHaveLength(2);
  });

  it.each(["agent_thought_chunk", "usage_update", "approval"])("renews the idle deadline on %s", async kind => {
    const timers = fakeTimers();
    const c = client(h, timers);
    const events = collect(c.submit(base));
    await flushMicrotasks();
    if (kind === "approval") permission();
    await timers.advance(590_000);
    if (kind === "approval") await c.approve!({ type: "approval_decision", approvalId: "agy:1:99", behavior: "allow" });
    else update(kind, { content: { text: "thinking" }, used: 1, size: 10 });
    await timers.advance(20_000);
    expect(h.sentCalls("session/cancel")).toHaveLength(0);
    await timers.advance(580_000);
    expect((await events).at(-1)).toMatchObject({ type: "error", message: expect.stringContaining("超时") });
  });

  it("uses startup mode changes and keeps the previous policy if set_mode fails", async () => {
    const c = client(h);
    const events = collect(c.submit(base));
    await c.setPermissionMode!("t1", "plan");
    expect(h.sentCalls("session/set_mode")).toHaveLength(0);
    await flushMicrotasks();
    expect(h.lastSent("session/set_mode")).toMatchObject({ params: { modeId: "plan" } });
    h.fail("session/set_mode", "unavailable");
    await expect(c.setPermissionMode!("t1", "bypassPermissions")).rejects.toThrow("unavailable");
    permission();
    h.respond("session/prompt", done);
    expect(h.sent.at(-1)).toMatchObject({ id: 99, result: { outcome: { outcome: "cancelled" } } });
    finish();
    await events;
  });

  it("propagates an explicit approval send failure", async () => {
    const c = client(h);
    const events = collect(c.submit(base));
    await flushMicrotasks();
    permission();
    h.invoke.mockRejectedValueOnce(new Error("broken pipe"));
    await expect(c.approve!({ type: "approval_decision", approvalId: "agy:1:99", behavior: "allow" })).rejects.toThrow("broken pipe");
    finish();
    await events;
  });

  it.each([
    [-32602, "invalid", "不认识模型"], [-1, "Unknown model ID", "不认识模型"], [-1, "timeout", "timeout"]
  ] as const)("classifies set_model error %i %s", async (code, message, expected) => {
    h.fail("session/set_model", message, code);
    const events = await collect(client(h).submit({ ...base, model: "custom" }));
    expect(events).toEqual([{ type: "error", message: expected === message ? message : expect.stringContaining(expected) }]);
  });

  it.each([ "denied", "AUTH required", "log in", "sign in", "credentials" ])("explains login for %s", async message => {
    h.fail("initialize", message, message === "denied" ? -32000 : -1);
    expect(await collect(client(h).submit(base))).toEqual([{ type: "error", message: "请先在终端运行 agy 并登录 Google 账号，然后重试。" }]);
  });

  it("restores the process default and reports its id in context usage", async () => {
    const c = client(h);
    h.respond("session/new", session);
    h.respond("session/set_model", {});
    const first = collect(c.submit({ ...base, model: "custom" }));
    await vi.waitFor(() => expect(h.sentCalls("session/prompt")).toHaveLength(1));
    finish();
    await first;
    const second = collect(c.submit({ ...base, sessionId: "s1" }));
    await vi.waitFor(() => expect(h.sentCalls("session/prompt")).toHaveLength(2));
    update("usage_update", { used: 1, size: 10 });
    finish();
    expect((await second).at(-1)).toMatchObject({ contextUsage: { model: "default" } });
    expect(h.sentCalls("session/set_model")).toMatchObject([{ params: { modelId: "custom" } }, { params: { modelId: "default" } }]);
  });

  it("drops a hung prompt on idle shutdown so the next generation resumes immediately", async () => {
    const timers = fakeTimers();
    const c = client(h, timers);
    const first = collect(c.submit(base));
    await flushMicrotasks();
    await c.cancel!("t1");
    await first;
    await timers.advance(60 * 60_000);
    expect(h.invoke).toHaveBeenCalledWith("agy_stop", { generation: 1 });
    h.setGeneration(2);
    h.respond("session/resume", session);
    h.respond("session/prompt", done);
    const second = collect(c.submit({ ...base, sessionId: "s1" }));
    await flushMicrotasks();
    expect(h.sentCalls("session/resume")).toHaveLength(1);
    expect((await second).at(-1)).toMatchObject({ type: "result" });
  });

  it("explicitly lifts plan restrictions when switching to acceptEdits and reuses the resumed session", async () => {
    const c = client(h);
    h.respond("session/prompt", done);
    h.respond("session/close", {});
    h.respond("session/resume", session);
    await collect(c.submit({ ...base, systemPrompt: "memory", permissionMode: "plan" }));
    expect(h.lastSent("session/new")).toMatchObject({ params: { _meta: { antigravity: {
      systemPrompt: { append: expect.stringMatching(/memory[\s\S]*读取.*列目录.*搜索.*不运行命令.*不写.*回复/) }
    } } } });
    const edit = { ...base, systemPrompt: "memory", sessionId: "s1", permissionMode: "acceptEdits" } as const;
    await collect(c.submit(edit));
    expect(h.lastSent("session/resume")).toMatchObject({ params: { _meta: { antigravity: {
      systemPrompt: { append: `memory\n\n${nonPlanInstructions}` }
    } } } });
    await collect(c.submit(edit));
    expect(h.sentCalls("session/resume")).toHaveLength(1);
    expect(h.sentCalls("session/prompt")).toHaveLength(3);
  });

  it.each(["default", "acceptEdits", "auto", "bypassPermissions", "dontAsk"] as const)(
    "sets the correct instructions on cold resume in %s mode", async permissionMode => {
      h.respond("session/resume", session);
      h.respond("session/prompt", done);
      await collect(client(h).submit({ ...base, sessionId: "s1", systemPrompt: "memory", permissionMode }));
      const append = permissionMode === "dontAsk" ? "memory" : `memory\n\n${nonPlanInstructions}`;
      expect(h.lastSent("session/resume")).toMatchObject({ params: {
        _meta: { antigravity: { systemPrompt: { append } } }
      } });
    }
  );

  it("includes non-plan instructions on a new session with no explicit mode", async () => {
    h.respond("session/prompt", done);
    await collect(client(h).submit(base));
    expect(h.lastSent("session/new")).toMatchObject({ params: {
      _meta: { antigravity: { systemPrompt: { append: nonPlanInstructions } } }
    } });
  });

  it.each(["plan", "dontAsk"] as const)("continues at most twice after automatic denial in %s", async permissionMode => {
    const events = collect(client(h).submit({ ...base, permissionMode }));
    await flushMicrotasks();
    for (let i = 0; i < 3; i++) {
      permission();
      h.line({ id: h.lastSent("session/prompt").id, result: { stopReason: i === 0 ? "cancelled" : "end_turn" } });
      await flushMicrotasks();
      expect(h.sentCalls("session/prompt")).toHaveLength(Math.min(i + 2, 3));
      expect(h.lastSent("session/prompt")).toMatchObject({ params: {
        sessionId: "s1", prompt: [{ text: expect.stringMatching(/权限模式.*拒绝.*只读/) }]
      } });
    }
    expect(await events).toMatchObject([{ type: "session_start" }, { type: "result" }]);
  });

  it("streams the read-only answer and stops retrying once no action was denied", async () => {
    const events = collect(client(h).submit({ ...base, permissionMode: "dontAsk" }));
    await flushMicrotasks();
    permission();
    finish();
    await flushMicrotasks();
    expect(h.sentCalls("session/prompt")).toHaveLength(2);
    update("agent_message_chunk", { content: { text: "方案" } });
    finish();
    await flushMicrotasks();
    expect(h.sentCalls("session/prompt")).toHaveLength(2);
    expect(await events).toMatchObject([
      { type: "session_start" }, { type: "text_delta", text: "方案" }, { type: "result" }
    ]);
  });

  it("never continues a user-cancelled run after automatic denial", async () => {
    const c = client(h);
    const events = collect(c.submit({ ...base, permissionMode: "plan" }));
    await flushMicrotasks();
    permission();
    await c.cancel!("t1");
    finish();
    await events;
    await flushMicrotasks();
    expect(h.sentCalls("session/prompt")).toHaveLength(1);
  });

  it("does not treat a resumed model as the process default", async () => {
    const c = client(h);
    h.respond("session/resume", { sessionId: "old", models: { ...session.models, currentModelId: "custom" } });
    h.respond("session/new", session);
    h.respond("session/prompt", done);
    h.respond("session/set_model", {});
    await collect(c.submit({ ...base, sessionId: "old" }));
    await collect(c.submit(base));
    expect(h.sentCalls("session/set_model")).toHaveLength(0);
    await collect(c.submit({ ...base, sessionId: "old" }));
    expect(h.lastSent("session/set_model")).toMatchObject({ params: { sessionId: "old", modelId: "default" } });
  });
});
