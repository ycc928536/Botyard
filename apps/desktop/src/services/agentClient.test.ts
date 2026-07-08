import { describe, expect, it, vi } from "vitest";
import {
  SIDECAR_START_TIMEOUT_MESSAGE,
  changedFilesFromValue,
  createTauriSidecarClient,
  createNdjsonParser,
  messageFromJsonValue,
  parseAgentEventLine,
  sidecarCommandOptions,
  unknownErrorMessage
} from "./agentClient";

describe("agent client helpers", () => {
  it("parses sidecar NDJSON lines into agent events", () => {
    expect(parseAgentEventLine('{"type":"text_delta","text":"hello"}')).toEqual({
      type: "text_delta",
      text: "hello"
    });
    expect(parseAgentEventLine("   ")).toBeUndefined();
  });

  it("returns error events for invalid sidecar output", () => {
    const event = parseAgentEventLine("{bad json");

    expect(event?.type).toBe("error");
    expect(event).toMatchObject({
      type: "error"
    });
  });

  it("parses sidecar events as soon as newline-delimited chunks arrive", () => {
    const events: unknown[] = [];
    const parser = createNdjsonParser((event) => events.push(event));

    parser.push('{"type":"session_start","sessionId":"abc"}\n{"type":"text_delta"');
    expect(events).toEqual([{ type: "session_start", sessionId: "abc" }]);

    parser.push(',"text":"partial"}\n');
    expect(events).toEqual([
      { type: "session_start", sessionId: "abc" },
      { type: "text_delta", text: "partial" }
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

  it("starts the bundled sidecar instead of pnpm dev and keeps request JSON out of argv", () => {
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
    expect(options.spawnOptions.env.CLAUDE_DESKTOP_TURN_REQUEST).toContain("secret-key");
  });

  it("serializes MCP server configs into the sidecar request", () => {
    const options = sidecarCommandOptions({
      prompt: "hello",
      threadId: "thread-test",
      mcpServers: {
        Filesystem: {
          type: "stdio",
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-filesystem"],
          env: { ROOT: "/Users/matrixy/project" }
        }
      }
    });

    const request = JSON.parse(options.spawnOptions.env.CLAUDE_DESKTOP_TURN_REQUEST);

    expect(request.mcpServers).toEqual({
      Filesystem: {
        type: "stdio",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-filesystem"],
        env: { ROOT: "/Users/matrixy/project" }
      }
    });
  });

  it("serializes advanced Claude Agent SDK options into the sidecar request", () => {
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

    const request = JSON.parse(options.spawnOptions.env.CLAUDE_DESKTOP_TURN_REQUEST);

    expect(request).toMatchObject({
      additionalDirectories: ["/workspace/shared"],
      tools: { type: "preset", preset: "claude_code" },
      toolAliases: { Bash: "mcp__workspace__bash" },
      agent: "planner",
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
      skills: "all",
      promptSuggestions: true,
      includeHookEvents: true,
      debug: true,
      allowDangerouslySkipPermissions: true
    });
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

  it("writes approval decisions to the active sidecar stdin", async () => {
    const written: string[] = [];
    const listeners: Record<string, (value: string) => void> = {};
    const child = {
      write: vi.fn(async (data: string) => {
        written.push(data);
      }),
      kill: vi.fn()
    };
    const command = {
      stdout: { on: vi.fn((event: string, callback: (value: string) => void) => { listeners[`stdout:${event}`] = callback; }) },
      stderr: { on: vi.fn() },
      on: vi.fn((event: string, callback: (value: unknown) => void) => { listeners[event] = callback as (value: string) => void; }),
      spawn: vi.fn(async () => child)
    };
    const client = createTauriSidecarClient(() => command);
    const iterator = client.submit({ prompt: "hello", threadId: "thread-test" })[Symbol.asyncIterator]();
    const nextEvent = iterator.next();

    await Promise.resolve();
    await client.approve?.({ type: "approval_decision", approvalId: "approval-1", behavior: "allow" });
    listeners.close?.({ code: 0 } as unknown as string);
    await nextEvent;

    expect(child.write).toHaveBeenCalledWith('{"type":"approval_decision","approvalId":"approval-1","behavior":"allow"}\n');
    expect(written).toEqual(['{"type":"approval_decision","approvalId":"approval-1","behavior":"allow"}\n']);
  });
});
