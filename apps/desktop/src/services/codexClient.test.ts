import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent } from "./agentClient";
import { createCodexClient } from "./codexClient";

async function collect(stream: AsyncIterable<AgentEvent>) {
  const events: AgentEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

const request = { threadId: "t", cwd: "/project", prompt: "审查", id: "run-1" };

/** Captures the emitter so a test can push JSONL lines while the run is in flight. */
function harness() {
  const invoke = vi.fn();
  let emit: ((line: string) => void) | undefined;
  const unlisten = vi.fn();
  const listen = vi.fn(async (_channel: string, handler: (event: { payload: string }) => void) => {
    emit = line => handler({ payload: line });
    return unlisten;
  });
  return { invoke, listen, unlisten, line: (text: string) => emit?.(text) };
}

describe("Codex streaming client", () => {
  let harnessState: ReturnType<typeof harness>;
  beforeEach(() => { harnessState = harness(); });

  it("sends only the run, directory and composed prompt — never credentials", async () => {
    const { invoke, listen } = harnessState;
    invoke.mockResolvedValue(undefined);
    await collect(createCodexClient({ invoke: invoke as never, listen: listen as never }).submit({
      ...request, systemPrompt: "reviewer", apiKey: "private", baseUrl: "custom",
      mcpServers: { test: { command: "test", type: "stdio", env: { KEY: "secret" } } }
    }));
    const [command, args] = invoke.mock.calls[0];
    expect(command).toBe("run_codex_stream");
    expect(args).toEqual({ runId: "run-1", cwd: "/project", prompt: "reviewer\n\n审查", sandbox: "workspace-write" });
    expect(JSON.stringify(args)).not.toContain("private");
    expect(JSON.stringify(args)).not.toContain("secret");
  });

  it("resumes the Codex session and keeps a plan-mode run read-only", async () => {
    const { invoke, listen } = harnessState;
    invoke.mockResolvedValue(undefined);
    await collect(createCodexClient({ invoke: invoke as never, listen: listen as never })
      .submit({ ...request, sessionId: "01a28ee9-888a", permissionMode: "plan" }));
    expect(invoke.mock.calls[0][1]).toMatchObject({ resumeSessionId: "01a28ee9-888a", sandbox: "read-only" });
  });

  const lost = "Codex 执行失败：Error: thread/resume: thread/resume failed: no rollout found for thread id 01a28ee9-888a (code -32600)";

  it("starts a new session, and says so, when the saved one is gone", async () => {
    const { invoke, listen, line } = harnessState;
    invoke.mockRejectedValueOnce(lost).mockImplementationOnce(async () => {
      line('{"type":"thread.started","thread_id":"new-id"}');
      line('{"type":"turn.completed","usage":{}}');
    });
    const events = await collect(createCodexClient({ invoke: invoke as never, listen: listen as never })
      .submit({ ...request, sessionId: "01a28ee9-888a" }));
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke.mock.calls[1][1]).not.toHaveProperty("resumeSessionId");
    expect(events.some(event => event.type === "error")).toBe(false);
    expect(events).toContainEqual(expect.objectContaining({ type: "session_start", sessionId: "new-id" }));
    expect(events).toContainEqual(expect.objectContaining({ type: "text_delta", text: expect.stringContaining("看不到更早的对话") }));
  });

  it("reports other resume failures without retrying", async () => {
    const { invoke, listen } = harnessState;
    invoke.mockRejectedValue("Codex 执行失败：401");
    const events = await collect(createCodexClient({ invoke: invoke as never, listen: listen as never })
      .submit({ ...request, sessionId: "01a28ee9-888a" }));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(events.at(-1)).toMatchObject({ type: "error", message: "Codex 执行失败：401" });
  });

  it("asks the CLI for its own worktree on an isolated task", async () => {
    const { invoke, listen } = harnessState;
    invoke.mockResolvedValue(undefined);
    await collect(createCodexClient({ invoke: invoke as never, listen: listen as never })
      .submit({ ...request, workspaceMode: "isolated", additionalDirectories: ["/extra"] }));
    expect(invoke.mock.calls[0][1]).toMatchObject({ worktree: true, additionalDirectories: ["/extra"] });
  });

  it("streams mapped events in order while the command runs", async () => {
    const { invoke, listen, line, unlisten } = harnessState;
    let finish!: () => void;
    invoke.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
    const client = createCodexClient({ invoke: invoke as never, listen: listen as never });
    const events = collect(client.submit(request));
    await vi.waitFor(() => expect(listen).toHaveBeenCalled());

    line('{"type":"thread.started","thread_id":"thr-1"}');
    line('{"type":"item.completed","item":{"id":"i1","item_type":"assistant_message","text":"已检查"}}');
    line('{"type":"turn.completed"}');
    finish();

    expect(await events).toEqual([
      { type: "session_start", sessionId: "thr-1" },
      { type: "text_delta", text: "已检查" },
      { type: "result", subtype: "success", sessionId: "thr-1" }
    ]);
    expect(unlisten).toHaveBeenCalled();
  });

  it("attaches the thread id to the result event, even across a retried (fresh) session, so usage snapshots key off the real session", async () => {
    const { invoke, listen, line } = harnessState;
    invoke.mockRejectedValueOnce(lost).mockImplementationOnce(async () => {
      line('{"type":"thread.started","thread_id":"new-id"}');
      line('{"type":"turn.completed","usage":{"input_tokens":5}}');
    });
    const events = await collect(createCodexClient({ invoke: invoke as never, listen: listen as never })
      .submit({ ...request, sessionId: "01a28ee9-888a" }));
    const result = events.find(event => event.type === "result");
    expect(result).toMatchObject({ sessionId: "new-id", usage: { input_tokens: 5 } });
  });

  it.each([undefined, "", ".", "~/repo", "C:relative", "/bad\0path"])("rejects invalid cwd %s", async cwd => {
    const { invoke, listen } = harnessState;
    const events = await collect(createCodexClient({ invoke: invoke as never, listen: listen as never })
      .submit({ ...request, cwd }));
    expect(events[0]?.type).toBe("error");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("surfaces the native failure, including stderr detail", async () => {
    const { invoke, listen } = harnessState;
    invoke.mockRejectedValueOnce(new Error("Codex 执行失败（exit status: 1）：quota exceeded"));
    const client = createCodexClient({ invoke: invoke as never, listen: listen as never });
    expect(await collect(client.submit({ ...request, id: undefined, cwd: "C:\\repo" })))
      .toEqual([{ type: "error", message: "Codex 执行失败（exit status: 1）：quota exceeded" }]);
    await client.cancel?.();
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("cancels the active native run and discards late output", async () => {
    const { invoke, listen, line } = harnessState;
    let finish!: () => void;
    invoke.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; })).mockResolvedValueOnce(true);
    const client = createCodexClient({ invoke: invoke as never, listen: listen as never });
    const events = collect(client.submit(request));
    await vi.waitFor(() => expect(listen).toHaveBeenCalled());
    await client.cancel?.();
    expect(invoke).toHaveBeenLastCalledWith("cancel_codex_run", { runId: request.id });
    line('{"type":"item.completed","item":{"id":"i1","item_type":"assistant_message","text":"迟到的回复"}}');
    expect(await events).toEqual([]);
    finish();
  });

  it("forwards an explicit model and reasoning level without credentials", async () => {
    const { invoke, listen } = harnessState;
    invoke.mockResolvedValue(undefined);
    await collect(createCodexClient({ invoke: invoke as never, listen: listen as never })
      .submit({ ...request, model: "custom", effort: "high", apiKey: "private" }));
    expect(invoke.mock.calls[0][1]).toMatchObject({ model: "custom", effort: "high" });
    expect(JSON.stringify(invoke.mock.calls[0][1])).not.toContain("private");
  });
});

it("surfaces an early CLI exit without a terminal event for recovery",async()=>{
  const {invoke,listen}=harness();
  invoke.mockResolvedValue(undefined);
  const client=createCodexClient({invoke:invoke as never,listen:listen as never});
  expect(await collect(client.submit(request))).toEqual([{type:"error",message:expect.stringContaining("提前结束")}]);
});
