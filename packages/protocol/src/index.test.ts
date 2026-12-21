import { describe, expect, it } from "vitest";

import { isSidecarCommand } from "./index.js";

describe("isSidecarCommand", () => {
  it("identifies a run control command", () => {
    expect(isSidecarCommand({
      type: "control",
      runId: "run-1",
      requestId: "request-1",
      action: "set_model",
      payload: { model: "claude-sonnet" },
    })).toBe(true);
  });

  it("identifies an inspect command with a diagnostic request payload", () => {
    expect(isSidecarCommand({
      type: "control",
      runId: "run-1",
      requestId: "request-1",
      action: "inspect",
      payload: { request: { prompt: "Inspect this workspace.", cwd: "/repo", model: "claude-sonnet" } },
    })).toBe(true);
  });

  it("identifies an active-run inspect command without a payload", () => {
    expect(isSidecarCommand({
      type: "control",
      runId: "run-1",
      requestId: "request-1",
      action: "inspect",
    })).toBe(true);
  });

  it("rejects malformed inspect diagnostic request payloads", () => {
    expect(isSidecarCommand({
      type: "control",
      runId: "run-1",
      requestId: "request-1",
      action: "inspect",
      payload: { request: { prompt: 42 } },
    })).toBe(false);
    expect(isSidecarCommand({
      type: "control",
      runId: "run-1",
      requestId: "request-1",
      action: "inspect",
      payload: { request: { prompt: "Inspect" }, unexpected: true },
    })).toBe(false);
  });

  it("rejects an unknown control action", () => {
    expect(isSidecarCommand({
      type: "control",
      runId: "run-1",
      requestId: "request-1",
      action: "shell",
    })).toBe(false);
  });

  it("identifies start and prompt commands", () => {
    expect(isSidecarCommand({
      type: "start",
      runId: "run-1",
      request: { prompt: "Explain this code." },
      userMessageId: "message-1",
    })).toBe(true);
    expect(isSidecarCommand({
      type: "prompt",
      runId: "run-1",
      prompt: "Continue.",
      userMessageId: "message-2",
    })).toBe(true);
  });

  it("rejects a start request with an invalid maxTurns", () => {
    expect(isSidecarCommand({
      type: "start",
      runId: "run-1",
      request: { prompt: "Explain this code.", maxTurns: "five" },
      userMessageId: "message-1",
    })).toBe(false);
  });

  it("rejects a start request with an invalid permission mode", () => {
    expect(isSidecarCommand({
      type: "start",
      runId: "run-1",
      request: { prompt: "Explain this code.", permissionMode: "all-access" },
      userMessageId: "message-1",
    })).toBe(false);
  });

  it("rejects a start request with malformed stdio MCP configuration", () => {
    expect(isSidecarCommand({
      type: "start",
      runId: "run-1",
      request: {
        prompt: "Explain this code.",
        mcpServers: { github: { type: "stdio", command: 42 } },
      },
      userMessageId: "message-1",
    })).toBe(false);
  });

  it("accepts a populated start request with typed options", () => {
    expect(isSidecarCommand({
      type: "start",
      runId: "run-1",
      userMessageId: "message-1",
      request: {
        id: "turn-1",
        prompt: "Explain this code.",
        cwd: "/repo",
        sessionId: "session-1",
        model: "claude-sonnet",
        fallbackModel: "claude-haiku",
        baseUrl: "https://example.test",
        apiKey: "token",
        maxTurns: 5,
        allowedTools: ["Read"],
        disallowedTools: ["Bash"],
        permissionMode: "acceptEdits",
        systemPrompt: "Be precise.",
        mcpServers: {
          github: {
            type: "stdio",
            command: "node",
            args: ["server.mjs"],
            env: { TOKEN: "value" },
          },
        },
        additionalDirectories: ["/repo/shared"],
        tools: { enabled: true },
        toolAliases: { read: "Read" },
        agent: "reviewer",
        agents: { reviewer: { model: "claude-haiku" } },
        forwardSubagentText: true,
        agentProgressSummaries: false,
        continue: true,
        forkSession: false,
        resumeSessionAt: "message-0",
        persistSession: true,
        enableFileCheckpointing: true,
        sandbox: { enabled: true },
        thinking: { mode: "adaptive" },
        effort: 2,
        maxThinkingTokens: 4096,
        maxBudgetUsd: 1.5,
        taskBudget: { total: 8 },
        plugins: [{ name: "example" }],
        skills: ["review"],
        settings: { color: "blue" },
        managedSettings: { locked: true },
        settingSources: ["project"],
        promptSuggestions: true,
        includeHookEvents: false,
        debug: true,
        debugFile: "/tmp/debug.log",
        extraArgs: { verbose: null },
        betas: ["feature"],
        pathToClaudeCodeExecutable: "/bin/claude",
        executable: "claude",
        executableArgs: ["--verbose"],
        outputFormat: { type: "json" },
        toolConfig: { maxOutput: 1000 },
        permissionPromptToolName: "ask_user",
        planModeInstructions: "Plan first.",
        allowDangerouslySkipPermissions: false,
        sdkOptions: { retry: 1 },
        retainedUnknownJsonField: { supported: true },
      },
    })).toBe(true);
  });

  it("identifies an approval decision with a supported behavior", () => {
    expect(isSidecarCommand({
      type: "approval_decision",
      runId: "run-1",
      approvalId: "approval-1",
      behavior: "allow",
    })).toBe(true);
    expect(isSidecarCommand({
      type: "approval_decision",
      runId: "run-1",
      approvalId: "approval-1",
      behavior: "defer",
    })).toBe(false);
  });

  it("rejects malformed command payloads", () => {
    expect(isSidecarCommand({
      type: "start",
      runId: "run-1",
      request: { prompt: 42 },
      userMessageId: "message-1",
    })).toBe(false);
    expect(isSidecarCommand({
      type: "prompt",
      runId: "run-1",
      prompt: "Continue.",
    })).toBe(false);
    expect(isSidecarCommand({
      type: "control",
      runId: "run-1",
      requestId: "request-1",
      action: "inspect",
      payload: undefined,
    })).toBe(false);
    expect(isSidecarCommand({
      type: "control",
      runId: "run-1",
      requestId: "request-1",
      action: "inspect",
      payload: () => undefined,
    })).toBe(false);
  });

  it("rejects payloads that cannot be represented in JSON", () => {
    const recursive: unknown[] = [];
    recursive.push(recursive);

    expect(isSidecarCommand({
      type: "control",
      runId: "run-1",
      requestId: "request-1",
      action: "inspect",
      payload: new Date(),
    })).toBe(false);
    expect(isSidecarCommand({
      type: "control",
      runId: "run-1",
      requestId: "request-1",
      action: "inspect",
      payload: recursive,
    })).toBe(false);
  });
});
