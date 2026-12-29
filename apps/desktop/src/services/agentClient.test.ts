import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SIDECAR_START_TIMEOUT_MESSAGE,
  changedFilesFromValue,
  createSidecarEnvelopeParser,
  createTauriSidecarClient,
  messageFromJsonValue,
  sidecarCommandOptions,
  unknownErrorMessage
} from "./agentClient";

type Listener = (value: unknown) => void;

function mockedUuid(value: string): ReturnType<typeof crypto.randomUUID> {
  return value as ReturnType<typeof crypto.randomUUID>;
}

function sidecarHarness() {
  const listeners: Record<string, Listener | undefined> = {};
  const child = {
    write: vi.fn(async (_data: string) => undefined),
    kill: vi.fn(async () => undefined)
  };
  const command = {
    stdout: { on: vi.fn((_event: string, callback: Listener) => { listeners.stdout = callback; }) },
    stderr: { on: vi.fn((_event: string, callback: Listener) => { listeners.stderr = callback; }) },
    on: vi.fn((event: string, callback: Listener) => { listeners[event] = callback; }),
    spawn: vi.fn(async () => child)
  };
  const factory = vi.fn(() => command);
  return {
    child,
    command,
    emitClose: (event: { code?: number | null; signal?: string | null } = { code: 0 }) => listeners.close?.(event),
    emitStderr: (chunk: string) => listeners.stderr?.(chunk),
    emitStdout: (envelope: unknown) => listeners.stdout?.(`${JSON.stringify(envelope)}\n`),
    factory
  };
}

async function nextTick() {
  await Promise.resolve();
  await Promise.resolve();
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("agent client helpers", () => {
  it("parses sidecar envelopes as soon as newline-delimited chunks arrive", () => {
    const envelopes: unknown[] = [];
    const parser = createSidecarEnvelopeParser((envelope) => envelopes.push(envelope));

    parser.push('{"type":"event","runId":"run-1","event":{"type":"session_start","sessionId":"abc"}}\n{"type":"event"');
    expect(envelopes).toEqual([
      { type: "event", runId: "run-1", event: { type: "session_start", sessionId: "abc" } }
    ]);

    parser.push(',"runId":"run-1","event":{"type":"text_delta","text":"partial"}}\n');
    expect(envelopes).toEqual([
      { type: "event", runId: "run-1", event: { type: "session_start", sessionId: "abc" } },
      { type: "event", runId: "run-1", event: { type: "text_delta", text: "partial" } }
    ]);
  });

  it("skips blank and malformed sidecar lines without failing the connection", () => {
    const envelopes: unknown[] = [];
    const parser = createSidecarEnvelopeParser((envelope) => envelopes.push(envelope));

    parser.push('\n{bad json\n');
    parser.push('{"type":"control_error","runId":"run-1","requestId":"req-1","action":"set_model","message":"boom"}');
    parser.flush();

    expect(envelopes).toEqual([
      { type: "control_error", runId: "run-1", requestId: "req-1", action: "set_model", message: "boom" }
    ]);
  });

  it("extracts changed files from protocol JSON values", () => {
    expect(changedFilesFromValue({
      changedFiles: [
        { path: "apps/desktop/src/App.tsx", plus: 12, minus: 4 },
        { path: 123, plus: 1, minus: 1 }
      ]
    })).toEqual([{ path: "apps/desktop/src/App.tsx", plus: 12, minus: 4 }]);
  });

  it("extracts display messages from JSON values", () => {
    expect(messageFromJsonValue({ message: "需要审批" }, "fallback")).toBe("需要审批");
    expect(messageFromJsonValue({ command: "pnpm test" }, "fallback")).toBe("pnpm test");
    expect(messageFromJsonValue(undefined, "fallback")).toBe("fallback");
  });

  it("starts the bundled persistent sidecar instead of pnpm dev", () => {
    const options = sidecarCommandOptions({
      prompt: "hello",
      threadId: "thread-test",
      apiKey: "secret-key",
      cwd: "/tmp/user-project"
    });

    expect(options.program).toBe("bin/agent-sidecar");
    expect(options.args).toEqual([]);
    expect(options.spawnOptions.cwd).toBeUndefined();
    expect(JSON.stringify(options)).not.toContain("pnpm");
    expect(JSON.stringify(options.args)).not.toContain("secret-key");
    expect(options.spawnOptions.env).toEqual({});
  });

  it("does not serialize turn configuration into the sidecar process environment", () => {
    const options = sidecarCommandOptions({
      prompt: "hello",
      threadId: "thread-test",
      mcpServers: {
        Filesystem: {
          type: "stdio",
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-filesystem"],
          env: { ROOT: "/Users/dev/project" }
        }
      }
    });

    expect(options.spawnOptions.env).toEqual({});
  });

  it("keeps advanced Claude Agent SDK options out of the process environment", () => {
    const options = sidecarCommandOptions({
      prompt: "hello",
      threadId: "thread-test",
      additionalDirectories: ["/workspace/shared"],
      tools: { type: "preset", preset: "claude_code" },
      toolAliases: { Bash: "mcp__workspace__bash" },
      agent: "planner",
      agents: {
        planner: {
          description: "Plans work",
          prompt: "Plan before coding",
          tools: ["Read"]
        }
      },
      forwardSubagentText: true,
      agentProgressSummaries: true,
      continue: true,
      forkSession: true,
      resumeSessionAt: "message-uuid",
      persistSession: false,
      enableFileCheckpointing: true,
      sandbox: { enabled: true, autoAllowBashIfSandboxed: true },
      thinking: { type: "adaptive" },
      effort: "high",
      maxThinkingTokens: 4096,
      maxBudgetUsd: 1.25,
      taskBudget: { total: 12000 },
      plugins: [{ type: "local", path: "/workspace/plugin" }],
      skills: "all",
      settings: { permissions: { allow: ["Read(*)"] } },
      managedSettings: { sandbox: { enabled: true } },
      settingSources: ["user", "project"],
      promptSuggestions: true,
      includeHookEvents: true,
      debug: true,
      debugFile: "/tmp/claude-debug.log",
      extraArgs: { verbose: null },
      betas: ["context-1m-2025-08-07"],
      pathToClaudeCodeExecutable: "/usr/local/bin/claude",
      executable: "node",
      executableArgs: ["--no-warnings"],
      outputFormat: { type: "text" },
      toolConfig: { askUserQuestion: { previewFormat: "html" } },
      permissionPromptToolName: "mcp__approval__prompt",
      planModeInstructions: "只产出计划。",
      allowDangerouslySkipPermissions: true
    });

    expect(options.spawnOptions.env).toEqual({});
  });

  it.each([
    ["passes the tool search path to the sidecar", async (): Promise<string> => "/a:/b", { PATH: "/a:/b" }],
    ["starts without PATH when it cannot be read", async (): Promise<string> => { throw new Error("no command"); }, {}],
  ] as const)("%s", async (_name, searchPath, env) => {
    const harness = sidecarHarness();
    const client = createTauriSidecarClient(harness.factory, searchPath);
    void client.submit({ prompt: "p", threadId: "t" })[Symbol.asyncIterator]().next();
    await vi.waitFor(() => expect(harness.factory).toHaveBeenCalled());
    expect(harness.factory).toHaveBeenCalledWith("bin/agent-sidecar", [], { env });
  });

  it("preserves useful messages from non-Error thrown values", () => {
    expect(unknownErrorMessage("permission denied", "fallback")).toBe("permission denied");
    expect(unknownErrorMessage({ message: "sidecar failed" }, "fallback")).toBe("sidecar failed");
    expect(unknownErrorMessage({ code: "NotAllowed", detail: "sidecar blocked" }, "fallback")).toBe(
      JSON.stringify({ code: "NotAllowed", detail: "sidecar blocked" })
    );
    expect(unknownErrorMessage(undefined, "fallback")).toBe("fallback");
  });

  it("has a clear timeout message for sidecar runs that produce no events", () => {
    expect(SIDECAR_START_TIMEOUT_MESSAGE).toContain("没有收到任何事件");
  });

  it("spawns one persistent sidecar and routes envelopes to their owning run streams", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(mockedUuid("run-one")).mockReturnValueOnce(mockedUuid("message-one")).mockReturnValueOnce(mockedUuid("run-two")).mockReturnValueOnce(mockedUuid("message-two"));
    const harness = sidecarHarness();
    const client = createTauriSidecarClient(harness.factory);
    const first = client.submit({ prompt: "first", threadId: "thread-one" })[Symbol.asyncIterator]();
    const second = client.submit({ prompt: "second", threadId: "thread-two" })[Symbol.asyncIterator]();
    const firstEvent = first.next();
    const secondEvent = second.next();

    await nextTick();
    expect(harness.factory).toHaveBeenCalledTimes(1);
    expect(harness.child.write).toHaveBeenCalledWith(expect.stringContaining('"type":"start"'));
    expect(harness.child.write).toHaveBeenCalledWith(expect.stringContaining('"runId":"run-one"'));
    expect(harness.child.write).toHaveBeenCalledWith(expect.stringContaining('"runId":"run-two"'));

    harness.emitStdout({ type: "event", runId: "run-two", event: { type: "text_delta", text: "two" } });
    harness.emitStdout({ type: "event", runId: "run-one", event: { type: "text_delta", text: "one" } });

    await expect(firstEvent).resolves.toEqual({ value: { type: "text_delta", text: "one" }, done: false });
    await expect(secondEvent).resolves.toEqual({ value: { type: "text_delta", text: "two" }, done: false });
  });

  it("resolves control acknowledgements and rejects control errors", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(mockedUuid("control-one")).mockReturnValueOnce(mockedUuid("control-two"));
    const harness = sidecarHarness();
    const client = createTauriSidecarClient(harness.factory);

    const accepted = client.rewindPreview!("run-one", "message-one");
    await nextTick();
    const acceptedCommand = JSON.parse(harness.child.write.mock.calls[0][0]);
    harness.emitStdout({
      type: "control_result",
      runId: "run-one",
      requestId: acceptedCommand.requestId,
      action: "rewind_preview",
      result: { canRewind: true, filesChanged: ["src/a.ts"] }
    });
    await expect(accepted).resolves.toEqual({ canRewind: true, filesChanged: ["src/a.ts"] });

    const rejected = client.inspect!("run-one");
    await nextTick();
    const rejectedCommand = JSON.parse(harness.child.write.mock.calls[1][0]);
    harness.emitStdout({
      type: "control_error",
      runId: "run-one",
      requestId: rejectedCommand.requestId,
      action: "inspect",
      message: "not available"
    });
    await expect(rejected).rejects.toThrow("not available");
  });

  it("sends interrupt before killing an unresponsive sidecar", async () => {
    vi.useFakeTimers();
    vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(mockedUuid("interrupt-request"));
    const harness = sidecarHarness();
    const client = createTauriSidecarClient(harness.factory);
    const cancelled = client.cancelRun!("run-one");

    await nextTick();
    expect(harness.child.write).toHaveBeenCalledWith(expect.stringContaining('"action":"interrupt"'));
    expect(harness.child.kill).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2_001);
    await expect(cancelled).resolves.toBeUndefined();
    expect(harness.child.kill).toHaveBeenCalledOnce();
  });

  it("closes the run stream when interrupt is acknowledged without a terminal event", async () => {
    vi.spyOn(crypto, "randomUUID")
      .mockReturnValueOnce(mockedUuid("run-one"))
      .mockReturnValueOnce(mockedUuid("message-one"))
      .mockReturnValueOnce(mockedUuid("interrupt-request"));
    const harness = sidecarHarness();
    const client = createTauriSidecarClient(harness.factory);
    const iterator = client.submit({ prompt: "first", threadId: "thread-one" })[Symbol.asyncIterator]();
    const pending = iterator.next();

    await nextTick();
    const cancelled = client.cancel!("thread-one");
    await nextTick();
    harness.emitStdout({ type: "control_result", runId: "run-one", requestId: "interrupt-request", action: "interrupt" });

    await expect(cancelled).resolves.toBeUndefined();
    await expect(pending).resolves.toEqual({ value: undefined, done: true });
    expect(harness.child.kill).not.toHaveBeenCalled();
  });

  it("closes the run stream without killing the sidecar if interrupt returns control_error", async () => {
    vi.spyOn(crypto, "randomUUID")
      .mockReturnValueOnce(mockedUuid("run-one"))
      .mockReturnValueOnce(mockedUuid("message-one"))
      .mockReturnValueOnce(mockedUuid("interrupt-request"));
    const harness = sidecarHarness();
    const client = createTauriSidecarClient(harness.factory);
    const iterator = client.submit({ prompt: "first", threadId: "thread-one" })[Symbol.asyncIterator]();
    const pending = iterator.next();

    await nextTick();
    const cancelled = client.cancel!("thread-one");
    await nextTick();
    harness.emitStdout({
      type: "control_error",
      runId: "run-one",
      requestId: "interrupt-request",
      action: "interrupt",
      message: "Unknown active run run-one"
    });

    await expect(cancelled).resolves.toBeUndefined();
    await expect(pending).resolves.toEqual({ value: undefined, done: true });
    expect(harness.child.kill).not.toHaveBeenCalled();
  });

  it("does not turn sidecar stderr warnings into run errors", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(mockedUuid("run-1")).mockReturnValueOnce(mockedUuid("user-1"));
    const harness = sidecarHarness();
    const client = createTauriSidecarClient(harness.factory);
    const iterator = client.submit({ prompt: "first", threadId: "thread-one" })[Symbol.asyncIterator]();
    const next = iterator.next();
    await vi.waitFor(() => expect(harness.child.write).toHaveBeenCalled());

    harness.emitStderr("(node:1) [CLAUDE_SDK_CAN_USE_TOOL_SHADOWED] Warning: canUseTool will not be invoked\n");
    harness.emitStdout({ type: "event", runId: "run-1", event: { type: "text_delta", text: "still running" } });

    await expect(next).resolves.toEqual({ value: { type: "text_delta", text: "still running" }, done: false });
    const end = iterator.next();
    harness.emitClose({ code: 0 });
    await expect(end).rejects.toThrow(/^Sidecar exited$/);
  });

  it("reports the end of stderr, without secrets, when the sidecar crashes", async () => {
    const harness = sidecarHarness();
    const client = createTauriSidecarClient(harness.factory);
    const next = client.submit({ prompt: "first", threadId: "thread-one" })[Symbol.asyncIterator]().next();
    const failure = next.then(() => "", (error: Error) => error.message);
    await vi.waitFor(() => expect(harness.child.write).toHaveBeenCalled());

    harness.emitStderr("old noise ".repeat(1000));
    harness.emitStderr("\nANTHROPIC_API_KEY=sk-ant-abcdefghijklmnopqrstuvwxyz\nError: Cannot find module 'sdk'\n");
    harness.emitClose({ code: 1 });

    const message = await failure;
    expect(message).toContain("Sidecar exited with code 1");
    expect(message).toContain("Cannot find module 'sdk'");
    expect(message).not.toContain("sk-ant-abcdefghijklmnopqrstuvwxyz");
    expect(message.length).toBeLessThan(2200);
  });

  it("resets after child close so a later run starts a new sidecar", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(mockedUuid("run-one")).mockReturnValueOnce(mockedUuid("message-one")).mockReturnValueOnce(mockedUuid("run-two")).mockReturnValueOnce(mockedUuid("message-two"));
    const first = sidecarHarness();
    const second = sidecarHarness();
    const factory = vi.fn().mockReturnValueOnce(first.command).mockReturnValueOnce(second.command);
    const client = createTauriSidecarClient(factory);
    const iterator = client.submit({ prompt: "first", threadId: "thread-one" })[Symbol.asyncIterator]();
    const firstEvent = iterator.next();

    await nextTick();
    first.emitClose({ code: 1 });
    await expect(firstEvent).rejects.toThrow("Sidecar exited with code 1");

    const next = client.submit({ prompt: "second", threadId: "thread-two" })[Symbol.asyncIterator]().next();
    await nextTick();
    expect(factory).toHaveBeenCalledTimes(2);
    second.emitStdout({ type: "event", runId: "run-two", event: { type: "text_delta", text: "restarted" } });
    await expect(next).resolves.toEqual({ value: { type: "text_delta", text: "restarted" }, done: false });
  });

  it("sends approvals for the active persistent run", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(mockedUuid("run-one")).mockReturnValueOnce(mockedUuid("message-one"));
    const harness = sidecarHarness();
    const client = createTauriSidecarClient(harness.factory);
    const iterator = client.submit({ prompt: "hello", threadId: "thread-test" })[Symbol.asyncIterator]();
    const firstEvent = iterator.next();

    await nextTick();
    await client.approve?.({ type: "approval_decision", approvalId: "approval-1", behavior: "allow" });
    expect(JSON.parse(harness.child.write.mock.calls.at(-1)?.[0] ?? "")).toEqual({
      type: "approval_decision",
      runId: "run-one",
      approvalId: "approval-1",
      behavior: "allow"
    });

    harness.emitStdout({ type: "event", runId: "run-one", event: { type: "text_delta", text: "approved" } });
    await firstEvent;
  });

  it("routes compatibility approvals to the run that requested them", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(mockedUuid("run-one")).mockReturnValueOnce(mockedUuid("message-one")).mockReturnValueOnce(mockedUuid("run-two")).mockReturnValueOnce(mockedUuid("message-two"));
    const harness = sidecarHarness();
    const client = createTauriSidecarClient(harness.factory);
    const first = client.submit({ prompt: "first", threadId: "thread-one" })[Symbol.asyncIterator]();
    const second = client.submit({ prompt: "second", threadId: "thread-two" })[Symbol.asyncIterator]();
    void first.next();
    void second.next();

    await nextTick();
    harness.emitStdout({
      type: "event",
      runId: "run-one",
      event: { type: "approval_request", approvalId: "approval-one", toolName: "Bash", message: "Allow?" }
    });
    await client.approve?.({ type: "approval_decision", approvalId: "approval-one", behavior: "allow" });

    expect(JSON.parse(harness.child.write.mock.calls.at(-1)?.[0] ?? "")).toMatchObject({
      type: "approval_decision",
      runId: "run-one",
      approvalId: "approval-one"
    });
  });

  it("times out an idle run without killing the shared sidecar", async () => {
    vi.useFakeTimers();
    vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(mockedUuid("run-one")).mockReturnValueOnce(mockedUuid("message-one"));
    const harness = sidecarHarness();
    const client = createTauriSidecarClient(harness.factory);
    const iterator = client.submit({ prompt: "hello", threadId: "thread-test" })[Symbol.asyncIterator]();
    const timedOut = iterator.next();

    await nextTick();
    await vi.advanceTimersByTimeAsync(20_001);
    await expect(timedOut).resolves.toEqual({
      value: { type: "error", message: SIDECAR_START_TIMEOUT_MESSAGE },
      done: false
    });
    expect(harness.child.kill).not.toHaveBeenCalled();
  });

  it("times out only the idle run while sibling streams continue", async () => {
    vi.useFakeTimers();
    vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(mockedUuid("run-one")).mockReturnValueOnce(mockedUuid("message-one")).mockReturnValueOnce(mockedUuid("run-two")).mockReturnValueOnce(mockedUuid("message-two"));
    const harness = sidecarHarness();
    const client = createTauriSidecarClient(harness.factory);
    const first = client.submit({ prompt: "first", threadId: "thread-one" })[Symbol.asyncIterator]();
    const second = client.submit({ prompt: "second", threadId: "thread-two" })[Symbol.asyncIterator]();
    const firstEvent = first.next();
    const secondEvent = second.next();

    await nextTick();
    harness.emitStdout({ type: "event", runId: "run-two", event: { type: "text_delta", text: "ready" } });
    await expect(secondEvent).resolves.toEqual({ value: { type: "text_delta", text: "ready" }, done: false });

    await vi.advanceTimersByTimeAsync(20_001);
    await expect(firstEvent).resolves.toEqual({
      value: { type: "error", message: SIDECAR_START_TIMEOUT_MESSAGE },
      done: false
    });
    const nextSecondEvent = second.next();
    harness.emitStdout({ type: "event", runId: "run-two", event: { type: "text_delta", text: "still-running" } });
    await expect(nextSecondEvent).resolves.toEqual({ value: { type: "text_delta", text: "still-running" }, done: false });
    expect(harness.child.kill).not.toHaveBeenCalled();
  });
});

describe("sidecar idle shutdown", () => {
  const idle = 300_000;
  const shutdown = '{"type":"shutdown"}\n';

  it("keeps a shared stream alive and restarts the idle countdown after reuse", async () => {
    vi.useFakeTimers();
    const harness = sidecarHarness();
    const client = createTauriSidecarClient(harness.factory);
    const run = client.submit({ prompt: "test", threadId: "thread" })[Symbol.asyncIterator]();
    const next = run.next();
    await vi.advanceTimersByTimeAsync(0);
    const { runId } = JSON.parse(harness.child.write.mock.calls[0][0]);
    harness.emitStdout({ type: "event", runId, event: { type: "text_delta", text: "ok" } });
    await next;
    await vi.advanceTimersByTimeAsync(idle * 2);
    expect(harness.child.write).not.toHaveBeenCalledWith(shutdown);
    harness.emitStdout({ type: "event", runId, event: { type: "result", subtype: "success" } });
    await vi.advanceTimersByTimeAsync(idle - 1);
    const control = client.inspect!(runId);
    await vi.advanceTimersByTimeAsync(idle);
    expect(harness.factory).toHaveBeenCalledOnce();
    expect(harness.child.write).not.toHaveBeenCalledWith(shutdown);
    const { requestId } = JSON.parse(harness.child.write.mock.calls[1][0]);
    harness.emitStdout({ type: "control_result", requestId, runId, action: "inspect" });
    await control;
    await vi.advanceTimersByTimeAsync(idle - 1);
    expect(harness.child.write).not.toHaveBeenCalledWith(shutdown);
    await vi.advanceTimersByTimeAsync(1);
    expect(harness.child.write).toHaveBeenLastCalledWith(shutdown);
    harness.emitClose();
    await vi.advanceTimersByTimeAsync(6_000);
    expect(harness.child.kill).not.toHaveBeenCalled();
  });

  it("ignores delayed output and close from an idle child after a new submit", async () => {
    vi.useFakeTimers();
    const first = sidecarHarness();
    const second = sidecarHarness();
    const client = createTauriSidecarClient(vi.fn().mockReturnValueOnce(first.command).mockReturnValueOnce(second.command));
    const old = client.submit({ prompt: "first", threadId: "one" })[Symbol.asyncIterator]().next();
    await vi.advanceTimersByTimeAsync(idle + 20_000);
    await old;
    expect(first.child.write).toHaveBeenLastCalledWith(shutdown);
    const next = client.submit({ prompt: "next", threadId: "two" })[Symbol.asyncIterator]().next();
    await vi.advanceTimersByTimeAsync(0);
    const { runId } = JSON.parse(second.child.write.mock.calls[0][0]);
    first.emitStdout({ type: "event", runId, event: { type: "error", message: "stale" } });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(first.child.kill).toHaveBeenCalledOnce();
    expect(second.child.kill).not.toHaveBeenCalled();
    first.emitClose();
    second.emitStdout({ type: "event", runId, event: { type: "result", subtype: "success" } });
    await expect(next).resolves.toMatchObject({ value: { type: "result" } });
  });

  it("injects a mid-run prompt into an active thread stream and keeps streaming until all turns finish", async () => {
    const harness = sidecarHarness();
    const client = createTauriSidecarClient(harness.factory);
    const iterator = client.submit({ prompt: "first", threadId: "thread-steer" })[Symbol.asyncIterator]();

    const firstNext = iterator.next();
    await vi.waitFor(() => expect(harness.child.write).toHaveBeenCalled());
    const { runId } = JSON.parse(harness.child.write.mock.calls[0][0]);

    const injectedId = await client.sendPromptToThread!("thread-steer", "需要最小化改动");
    expect(injectedId).toBeTruthy();
    expect(JSON.parse(harness.child.write.mock.calls[1][0])).toMatchObject({
      type: "prompt",
      runId,
      prompt: "需要最小化改动",
      userMessageId: injectedId
    });
    expect(await client.sendPromptToThread!("unknown-thread", "ignored")).toBeUndefined();

    harness.emitStdout({ type: "event", runId, event: { type: "result", subtype: "success", result: "turn-1" } });
    await expect(firstNext).resolves.toMatchObject({ done: false, value: { type: "result", result: "turn-1" } });

    const secondNext = iterator.next();
    harness.emitStdout({ type: "event", runId, event: { type: "text_delta", text: "turn-2" } });
    await expect(secondNext).resolves.toMatchObject({ done: false, value: { type: "text_delta", text: "turn-2" } });

    const thirdNext = iterator.next();
    harness.emitStdout({ type: "event", runId, event: { type: "result", subtype: "success", result: "turn-2" } });
    await expect(thirdNext).resolves.toMatchObject({ done: false, value: { type: "result", result: "turn-2" } });

    await expect(iterator.next()).resolves.toMatchObject({ done: true });
  });
});
