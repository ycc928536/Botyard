import { describe, expect, it, vi } from "vitest";

import type { ClaudeAgentEvent, ClaudeTurnRequest } from "@app/protocol";

import { createSdkQueryArgs, runClaudeTurn, type ClaudeQueryFunction } from "./runner.js";

async function* messages(items: unknown[]) {
  for (const item of items) {
    yield item;
  }
}

const baseRequest: ClaudeTurnRequest = {
  id: "request-1",
  prompt: "hello",
  cwd: "/workspace",
  allowedTools: ["Read"],
  maxTurns: 4,
};

describe("runClaudeTurn", () => {
  it("calls query with includePartialMessages and forwards request options", async () => {
    const query = vi.fn<ClaudeQueryFunction>(() => messages([]));
    const events: ClaudeAgentEvent[] = [];

    await runClaudeTurn(baseRequest, (event) => {
      events.push(event);
    }, { query });

    expect(query).toHaveBeenCalledWith({
      prompt: "hello",
      options: expect.objectContaining({
        includePartialMessages: true,
        cwd: "/workspace",
        allowedTools: ["Read"],
        maxTurns: 4,
      }),
    });
  });

  it("passes model, fallback model, and API environment overrides to the SDK", async () => {
    const query = vi.fn<ClaudeQueryFunction>(() => messages([]));

    await runClaudeTurn({
      ...baseRequest,
      apiKey: "test-api-key",
      baseUrl: "https://gateway.example.test",
      model: "claude-custom-main",
      fallbackModel: "claude-custom-fallback",
      permissionMode: "acceptEdits",
    }, () => undefined, { query });

    expect(query).toHaveBeenCalledWith({
      prompt: "hello",
      options: expect.objectContaining({
        model: "claude-custom-main",
        fallbackModel: "claude-custom-fallback",
        permissionMode: "acceptEdits",
        env: expect.objectContaining({
          ANTHROPIC_API_KEY: "test-api-key",
          ANTHROPIC_BASE_URL: "https://gateway.example.test",
          CLAUDE_AGENT_SDK_CLIENT_APP: "codebench/0.1.0",
        }),
      }),
    });
  });

  it("passes MCP server configs through to the SDK", async () => {
    const query = vi.fn<ClaudeQueryFunction>(() => messages([]));

    await runClaudeTurn({
      ...baseRequest,
      mcpServers: {
        Filesystem: {
          type: "stdio",
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-filesystem"],
          env: { ROOT: "/Users/matrixy/project" },
        },
      },
    }, () => undefined, { query });

    expect(query).toHaveBeenCalledWith({
      prompt: "hello",
      options: expect.objectContaining({
        mcpServers: {
          Filesystem: {
            type: "stdio",
            command: "npx",
            args: ["-y", "@modelcontextprotocol/server-filesystem"],
            env: { ROOT: "/Users/matrixy/project" },
          },
        },
      }),
    });
  });

  it("passes advanced Claude Agent SDK options through to query", async () => {
    const query = vi.fn<ClaudeQueryFunction>(() => messages([]));

    await runClaudeTurn({
      ...baseRequest,
      additionalDirectories: ["/workspace/shared"],
      tools: { type: "preset", preset: "claude_code" },
      toolAliases: { Bash: "mcp__workspace__bash" },
      agent: "planner",
      agents: {
        planner: {
          description: "Plans work",
          prompt: "Plan before coding",
          tools: ["Read"],
        },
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
      allowDangerouslySkipPermissions: true,
    }, () => undefined, { query });

    expect(query).toHaveBeenCalledWith({
      prompt: "hello",
      options: expect.objectContaining({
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
        allowDangerouslySkipPermissions: true,
      }),
    });
  });

  it("maps session, text, tool, result, and execution-error messages into protocol events", async () => {
    const query = vi.fn<ClaudeQueryFunction>(() =>
      messages([
        { type: "system", subtype: "init", session_id: "session-1" },
        {
          type: "stream_event",
          session_id: "session-1",
          event: {
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: "Hi" },
          },
        },
        {
          type: "assistant",
          session_id: "session-1",
          message: {
            content: [
              { type: "text", text: " there" },
              { type: "tool_use", id: "tool-1", name: "Read", input: { file_path: "a.ts" } },
            ],
          },
        },
        {
          type: "user",
          session_id: "session-1",
          message: {
            content: [
              {
                type: "tool_result",
                tool_use_id: "tool-1",
                content: "contents",
                is_error: false,
              },
            ],
          },
        },
        {
          type: "result",
          subtype: "success",
          session_id: "session-1",
          result: "done",
          duration_ms: 12,
          total_cost_usd: 0.01,
          usage: { input_tokens: 1, output_tokens: 2 },
        },
        {
          type: "result",
          subtype: "error_during_execution",
          session_id: "session-1",
          errors: ["boom"],
        },
      ]),
    );
    const events: ClaudeAgentEvent[] = [];

    await runClaudeTurn(baseRequest, (event) => {
      events.push(event);
    }, { query });

    expect(events).toEqual([
      { type: "session_start", sessionId: "session-1", requestId: "request-1" },
      { type: "text_delta", sessionId: "session-1", text: "Hi" },
      {
        type: "tool_start",
        sessionId: "session-1",
        toolUseId: "tool-1",
        name: "Read",
        input: { file_path: "a.ts" },
      },
      {
        type: "tool_stop",
        sessionId: "session-1",
        toolUseId: "tool-1",
        content: "contents",
        isError: false,
      },
      {
        type: "result",
        sessionId: "session-1",
        subtype: "success",
        result: "done",
        durationMs: 12,
        totalCostUsd: 0.01,
        usage: { input_tokens: 1, output_tokens: 2 },
      },
      {
        type: "result",
        sessionId: "session-1",
        subtype: "error_during_execution",
        errors: ["boom"],
      },
      {
        type: "error",
        sessionId: "session-1",
        message: "boom",
        code: "error_during_execution",
      },
    ]);
  });

  it("emits assistant text when no partial text stream was received", async () => {
    const query = vi.fn<ClaudeQueryFunction>(() =>
      messages([
        { type: "system", subtype: "init", session_id: "session-1" },
        {
          type: "assistant",
          session_id: "session-1",
          message: {
            content: [
              { type: "text", text: "完整 assistant 文本" },
            ],
          },
        },
      ]),
    );
    const events: ClaudeAgentEvent[] = [];

    await runClaudeTurn(baseRequest, (event) => {
      events.push(event);
    }, { query });

    expect(events).toEqual([
      { type: "session_start", sessionId: "session-1", requestId: "request-1" },
      { type: "text_delta", sessionId: "session-1", text: "完整 assistant 文本" },
    ]);
  });

  it("buffers tool input JSON deltas and emits one readable tool start event", async () => {
    const query = vi.fn<ClaudeQueryFunction>(() =>
      messages([
        { type: "system", subtype: "init", session_id: "session-1" },
        {
          type: "stream_event",
          session_id: "session-1",
          event: {
            type: "content_block_delta",
            content_block: { type: "tool_use", id: "tool-1" },
            delta: { type: "input_json_delta", partial_json: "{\"path\":" },
          },
        },
        {
          type: "stream_event",
          session_id: "session-1",
          event: {
            type: "content_block_delta",
            content_block: { type: "tool_use", id: "tool-1", name: "Read" },
            delta: { type: "input_json_delta", partial_json: "\"/Users/matrixy/Downloads/build_docker.sh\"}" },
          },
        },
      ]),
    );
    const events: ClaudeAgentEvent[] = [];

    await runClaudeTurn(baseRequest, (event) => {
      events.push(event);
    }, { query });

    expect(events).toEqual([
      { type: "session_start", sessionId: "session-1", requestId: "request-1" },
      {
        type: "tool_start",
        sessionId: "session-1",
        toolUseId: "tool-1",
        name: "Read",
        input: { path: "/Users/matrixy/Downloads/build_docker.sh" },
      },
    ]);
  });

  it("does not re-emit assistant text that already arrived through partial stream deltas", async () => {
    const query = vi.fn<ClaudeQueryFunction>(() =>
      messages([
        { type: "system", subtype: "init", session_id: "session-1" },
        {
          type: "stream_event",
          session_id: "session-1",
          event: {
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: "你好！" },
          },
        },
        {
          type: "stream_event",
          session_id: "session-1",
          event: {
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: "👋 有什么我可以帮你的吗？" },
          },
        },
        {
          type: "assistant",
          session_id: "session-1",
          message: {
            content: [
              { type: "text", text: "你好！👋 有什么我可以帮你的吗？" },
            ],
          },
        },
      ]),
    );
    const events: ClaudeAgentEvent[] = [];

    await runClaudeTurn(baseRequest, (event) => {
      events.push(event);
    }, { query });

    expect(events).toEqual([
      { type: "session_start", sessionId: "session-1", requestId: "request-1" },
      { type: "text_delta", sessionId: "session-1", text: "你好！" },
      { type: "text_delta", sessionId: "session-1", text: "👋 有什么我可以帮你的吗？" },
    ]);
  });

  it("auto-approves read-only codebench MCP tools in acceptEdits mode but still asks for verification runs", async () => {
    let canUseTool: Parameters<ClaudeQueryFunction>[0]["options"]["canUseTool"] | undefined;
    const query = vi.fn<ClaudeQueryFunction>((args) => {
      canUseTool = args.options.canUseTool;
      return messages([]);
    });
    const events: ClaudeAgentEvent[] = [];
    await runClaudeTurn({ ...baseRequest, permissionMode: "acceptEdits" }, (event) => { events.push(event); }, {
      query,
      approvalDecisions: { waitForDecision: () => new Promise(() => undefined) },
    });
    const context = { toolUseID: "t1", signal: new AbortController().signal } as never;

    const status = await canUseTool?.("mcp__codebench__codebench_git_status", {}, context);
    expect(status?.behavior).toBe("allow");
    expect(events.some((event) => event.type === "approval_request")).toBe(false);

    void canUseTool?.("mcp__codebench__codebench_run_verification", { id: "test" }, context);
    await Promise.resolve();
    await Promise.resolve();
    expect(events.some((event) => event.type === "approval_request")).toBe(true);
  });

  it("waits for an allow approval decision before allowing a tool", async () => {
    let capturedCanUseTool: Parameters<ClaudeQueryFunction>[0]["options"]["canUseTool"] | undefined;
    const query = vi.fn<ClaudeQueryFunction>((args) => {
      capturedCanUseTool = args.options.canUseTool;
      return messages([]);
    });
    const events: ClaudeAgentEvent[] = [];
    let resolveDecision: (decision: { type: "approval_decision"; approvalId: string; behavior: "allow" }) => void = () => undefined;
    const approvalDecisionPromise = new Promise<{ type: "approval_decision"; approvalId: string; behavior: "allow" }>((resolve) => {
      resolveDecision = resolve;
    });

    await runClaudeTurn(baseRequest, (event) => {
      events.push(event);
    }, {
      query,
      approvalDecisions: {
        waitForDecision: () => approvalDecisionPromise,
      },
    });
    const decisionPromise = capturedCanUseTool?.("Bash", { command: "pwd" }, {
      blockedPath: "/workspace/secret",
      decisionReason: "path_outside_workspace",
      title: "Claude wants to run pwd",
      displayName: "Run shell command",
      description: "Claude will inspect the current directory.",
      toolUseID: "tool-approval-1",
      agentID: "agent-1",
      requestId: "control-1",
      signal: new AbortController().signal,
    });
    const approvalRequest = events.find((event) => event.type === "approval_request");
    resolveDecision({ type: "approval_decision", approvalId: approvalRequest?.approvalId ?? "", behavior: "allow" });
    const decision = await decisionPromise;

    expect(events).toEqual([
      {
        type: "approval_request",
        approvalId: expect.stringMatching(/^approval-/),
        toolName: "Bash",
        input: { command: "pwd" },
        message: "Claude wants to run pwd",
        details: {
          blockedPath: "/workspace/secret",
          decisionReason: "path_outside_workspace",
          title: "Claude wants to run pwd",
          displayName: "Run shell command",
          description: "Claude will inspect the current directory.",
          toolUseID: "tool-approval-1",
          agentID: "agent-1",
          requestId: "control-1",
        },
      },
    ]);
    expect(decision).toEqual({
      behavior: "allow",
      updatedInput: { command: "pwd" },
      decisionClassification: "user_temporary",
    });
  });

  it("waits for a deny approval decision before denying a tool", async () => {
    let capturedCanUseTool: Parameters<ClaudeQueryFunction>[0]["options"]["canUseTool"] | undefined;
    const query = vi.fn<ClaudeQueryFunction>((args) => {
      capturedCanUseTool = args.options.canUseTool;
      return messages([]);
    });
    const events: ClaudeAgentEvent[] = [];

    await runClaudeTurn(baseRequest, (event) => {
      events.push(event);
    }, {
      query,
      approvalDecisions: {
        waitForDecision: (approvalId) => Promise.resolve({ type: "approval_decision", approvalId, behavior: "deny" }),
      },
    });
    const decision = await capturedCanUseTool?.("Bash", { command: "rm -rf build" });

    expect(events[0]).toMatchObject({
      type: "approval_request",
      approvalId: expect.stringMatching(/^approval-/),
      toolName: "Bash",
    });
    expect(decision).toEqual({
      behavior: "deny",
      message: "Bash 已被用户拒绝。",
      decisionClassification: "user_reject",
    });
  });
});

it("isolates custom endpoints while preserving explicit empty sources and SDK defaults", () => {
  vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "global");
  try {
    const request = { ...baseRequest, baseUrl: "https://example.test", apiKey: "profile" };
    const options = createSdkQueryArgs(request, "ping").options;
    expect(options.settingSources).toEqual(["project", "local"]);
    expect(options.env?.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
    expect(options.env?.ANTHROPIC_API_KEY).toBe("profile");
    expect(createSdkQueryArgs({ ...request, settingSources: [] }, "ping").options.settingSources).toEqual([]);
    expect(createSdkQueryArgs(baseRequest, "ping").options.env?.ANTHROPIC_AUTH_TOKEN).toBe("global");
  } finally {
    vi.unstubAllEnvs();
  }
});

it("explains missing GLM credentials before invoking Claude", async () => {
  const query = vi.fn<ClaudeQueryFunction>(() => messages([]));
  const emit = vi.fn();
  await runClaudeTurn({ ...baseRequest, baseUrl: "https://open.bigmodel.cn/api/anthropic", model: "glm-5.3" }, emit, { query });
  expect(query).not.toHaveBeenCalled();
  expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: "error", message: expect.stringContaining("填写密钥") }));
});

it("uses the GLM profile token for BigModel and explains authentication failures", async () => {
  const request = { ...baseRequest, baseUrl: "https://open.bigmodel.cn/api/anthropic", apiKey: "test-glm" };
  const env = createSdkQueryArgs(request, "hello").options.env;
  expect(env?.ANTHROPIC_AUTH_TOKEN).toBe("test-glm");
  expect(env?.ANTHROPIC_API_KEY).toBeUndefined();
  const emit = vi.fn();
  await runClaudeTurn(request, emit, { query: () => messages([{type:"assistant",error:"authentication_failed"}]) });
  expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type:"error", message:expect.stringContaining("智谱认证失败") }));
});

it("forwards task lifecycle updates without exposing the background prompt", async()=>{
  const {mapSdkMessage}=await import("./runner.js");
  for (const subtype of ["task_started","task_progress","task_notification"]) {
    const [event]=mapSdkMessage({type:"system",subtype,task_id:"bg1",prompt:"private-data",description:"check",status:"completed"});
    expect(event).toMatchObject({type:"sdk_message",messageType:"background_task",payload:{id:"bg1",status:subtype==="task_notification"?"completed":"running"}});
    expect(JSON.stringify(event)).not.toContain("private-data");
  }
});

it("does not send a manual official key to an inherited proxy",()=>{
  vi.stubEnv("ANTHROPIC_BASE_URL","https://inherited.example.test");
  vi.stubEnv("ANTHROPIC_AUTH_TOKEN","wrong-token");
  try {
    const {options}=createSdkQueryArgs({...baseRequest,apiKey:"key-only"},"hello");
    expect(options.env?.ANTHROPIC_BASE_URL).toBeUndefined();
    expect(options.env?.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
    expect(options.env?.ANTHROPIC_API_KEY).toBe("key-only");
    expect(options.settingSources).not.toContain("user");
  } finally {vi.unstubAllEnvs();}
});
