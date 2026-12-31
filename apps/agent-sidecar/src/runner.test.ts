import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import type { ClaudeAgentEvent, ClaudeTurnRequest } from "@app/protocol";

import { RunManager } from "./runManager.js";
import { createSdkQueryArgs, type ClaudeQueryFunction } from "./runner.js";

async function* messages(items: unknown[]) {
  for (const item of items) {
    yield item;
  }
}

/** One turn through the same path the desktop app uses. */
async function runTurn(
  request: ClaudeTurnRequest,
  emit: (event: ClaudeAgentEvent) => void,
  { query, attachmentsRoot }: { query: ClaudeQueryFunction; attachmentsRoot?: string },
) {
  const manager = new RunManager({
    query,
    attachmentsRoot,
    emit: envelope => { if (envelope.type === "event") emit(envelope.event); },
  });
  await manager.handle({ type: "start", runId: "run", request, userMessageId: "11111111-1111-4111-8111-111111111111" });
  await vi.waitFor(() => expect(manager.hasRun("run")).toBe(false));
}

const baseRequest: ClaudeTurnRequest = {
  id: "request-1",
  prompt: "hello",
  cwd: "/workspace",
  allowedTools: ["Read"],
  maxTurns: 4,
};

describe("a turn", () => {
  it("calls query with includePartialMessages and forwards request options", async () => {
    const query = vi.fn<ClaudeQueryFunction>(() => messages([]));
    const events: ClaudeAgentEvent[] = [];

    await runTurn(baseRequest, (event) => {
      events.push(event);
    }, { query });

    expect(query).toHaveBeenCalledWith({
      prompt: expect.anything(),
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

    await runTurn({
      ...baseRequest,
      apiKey: "test-api-key",
      baseUrl: "https://gateway.example.test",
      model: "claude-custom-main",
      fallbackModel: "claude-custom-fallback",
      permissionMode: "acceptEdits",
    }, () => undefined, { query });

    expect(query).toHaveBeenCalledWith({
      prompt: expect.anything(),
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

    await runTurn({
      ...baseRequest,
      mcpServers: {
        Filesystem: {
          type: "stdio",
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-filesystem"],
          env: { ROOT: "/Users/dev/project" },
        },
      },
    }, () => undefined, { query });

    expect(query).toHaveBeenCalledWith({
      prompt: expect.anything(),
      options: expect.objectContaining({
        mcpServers: expect.objectContaining({
          Filesystem: {
            type: "stdio",
            command: "npx",
            args: ["-y", "@modelcontextprotocol/server-filesystem"],
            env: { ROOT: "/Users/dev/project" },
          },
        }),
      }),
    });
  });

  it("passes advanced Claude Agent SDK options through to query", async () => {
    const query = vi.fn<ClaudeQueryFunction>(() => messages([]));

    await runTurn({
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
      prompt: expect.anything(),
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
          modelUsage: { "claude-opus": { inputTokens: 3, outputTokens: 4 } },
        },
      ]),
    );
    const events: ClaudeAgentEvent[] = [];

    await runTurn(baseRequest, (event) => {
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
        modelUsage: { "claude-opus": { inputTokens: 3, outputTokens: 4 } },
      },
    ]);
  });

  it("reports a failed execution as a result and an error", async () => {
    const events: ClaudeAgentEvent[] = [];
    await runTurn(baseRequest, (event) => { events.push(event); }, {
      query: () => messages([{ type: "result", subtype: "error_during_execution", session_id: "session-1", errors: ["boom"] }]),
    });
    expect(events).toEqual([
      { type: "result", sessionId: "session-1", subtype: "error_during_execution", errors: ["boom"] },
      { type: "error", sessionId: "session-1", message: "boom", code: "error_during_execution" },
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

    await runTurn(baseRequest, (event) => {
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
            delta: { type: "input_json_delta", partial_json: "\"/Users/dev/Downloads/build_docker.sh\"}" },
          },
        },
      ]),
    );
    const events: ClaudeAgentEvent[] = [];

    await runTurn(baseRequest, (event) => {
      events.push(event);
    }, { query });

    expect(events).toEqual([
      { type: "session_start", sessionId: "session-1", requestId: "request-1" },
      {
        type: "tool_start",
        sessionId: "session-1",
        toolUseId: "tool-1",
        name: "Read",
        input: { path: "/Users/dev/Downloads/build_docker.sh" },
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

    await runTurn(baseRequest, (event) => {
      events.push(event);
    }, { query });

    expect(events).toEqual([
      { type: "session_start", sessionId: "session-1", requestId: "request-1" },
      { type: "text_delta", sessionId: "session-1", text: "你好！" },
      { type: "text_delta", sessionId: "session-1", text: "👋 有什么我可以帮你的吗？" },
    ]);
  });

  it("auto-approves read-only codebench MCP tools in acceptEdits mode but still asks for verification runs", async () => {
    const events: ClaudeAgentEvent[] = [];
    const { canUseTool } = createSdkQueryArgs({ ...baseRequest, permissionMode: "acceptEdits" }, "hello",
      { approvalDecisions: { waitForDecision: () => new Promise(() => undefined) } },
      (event) => { events.push(event); }).options;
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
    const events: ClaudeAgentEvent[] = [];
    let resolveDecision: (decision: { type: "approval_decision"; approvalId: string; behavior: "allow" }) => void = () => undefined;
    const approvalDecisionPromise = new Promise<{ type: "approval_decision"; approvalId: string; behavior: "allow" }>((resolve) => {
      resolveDecision = resolve;
    });

    const { canUseTool: capturedCanUseTool } = createSdkQueryArgs(baseRequest, "hello",
      { approvalDecisions: { waitForDecision: () => approvalDecisionPromise } },
      (event) => { events.push(event); }).options;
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
    const events: ClaudeAgentEvent[] = [];

    const { canUseTool: capturedCanUseTool } = createSdkQueryArgs(baseRequest, "hello",
      { approvalDecisions: { waitForDecision: (approvalId) => Promise.resolve({ type: "approval_decision", approvalId, behavior: "deny" }) } },
      (event) => { events.push(event); }).options;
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
  await runTurn({ ...baseRequest, baseUrl: "https://open.bigmodel.cn/api/anthropic", model: "glm-5.3" }, emit, { query });
  expect(query).not.toHaveBeenCalled();
  expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: "error", message: expect.stringContaining("填写密钥") }));
});

it("uses the GLM profile token for BigModel and explains authentication failures", async () => {
  const request = { ...baseRequest, baseUrl: "https://open.bigmodel.cn/api/anthropic", apiKey: "test-glm" };
  const env = createSdkQueryArgs(request, "hello").options.env;
  expect(env?.ANTHROPIC_AUTH_TOKEN).toBe("test-glm");
  expect(env?.ANTHROPIC_API_KEY).toBeUndefined();
  const emit = vi.fn();
  await runTurn(request, emit, { query: () => messages([{type:"assistant",error:"authentication_failed"}]) });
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

it("reports a context compaction instead of another session start", async()=>{
  const {mapSdkMessage}=await import("./runner.js");
  expect(mapSdkMessage({type:"system",subtype:"compact_boundary",session_id:"s1",
    compact_metadata:{trigger:"auto",pre_tokens:167000,post_tokens:21000}})).toEqual([
    {type:"sdk_message",sessionId:"s1",messageType:"compaction",payload:{trigger:"auto",preTokens:167000}}
  ]);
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

describe("sub-agent text", () => {
  const stream = [
    { type: "system", subtype: "init", session_id: "s" },
    { type: "stream_event", session_id: "s", parent_tool_use_id: "task-1", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "子片段" } } },
    { type: "assistant", session_id: "s", parent_tool_use_id: "task-1", message: { content: [{ type: "text", text: "子结论" }] } },
    { type: "assistant", session_id: "s", parent_tool_use_id: null, message: { content: [{ type: "text", text: "主回复" }] } },
    { type: "stream_event", session_id: "s", parent_tool_use_id: null, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "主片段" } } },
    { type: "assistant", session_id: "s", parent_tool_use_id: "task-1", message: { content: [{ type: "text", text: "子补充" }] } },
  ];
  async function texts(forwardSubagentText?: boolean) {
    const events: ClaudeAgentEvent[] = [];
    await runTurn({ ...baseRequest, forwardSubagentText }, (event) => { events.push(event); }, { query: () => messages(stream) });
    return events.flatMap(event => event.type === "text_delta" ? [[event.text, event.parentToolUseId]] : []);
  }

  it("is tagged with its parent and never suppresses the main reply", async () => {
    expect(await texts(true)).toEqual([["子结论", "task-1"], ["主回复", undefined], ["主片段", undefined], ["子补充", "task-1"]]);
  });

  it("is dropped when forwarding is off", async () => {
    expect(await texts()).toEqual([["主回复", undefined], ["主片段", undefined]]);
  });
});

// The command is only a string handed to the permission callbacks; nothing runs it.
describe("risky Bash commands", () => {
  const bash = { tool_name: "Bash", tool_input: { command: "rm -rf build" } };
  const reason = "会删除文件";

  function setup(patch: Partial<ClaudeTurnRequest>, behavior: "allow" | "deny" = "deny") {
    const request: ClaudeTurnRequest = { ...baseRequest, ...patch };
    const events: ClaudeAgentEvent[] = [];
    const args = createSdkQueryArgs(request, "hi",
      { approvalDecisions: { waitForDecision: async approvalId => ({ type: "approval_decision", approvalId, behavior }) } },
      event => { events.push(event); });
    const matcher = (args.options.hooks as Record<string, Array<{ matcher?: string; hooks: Array<(input: unknown) => Promise<unknown>> }>>).PreToolUse![0]!;
    return { request, events, matcher, hook: (input: unknown = bash) => matcher.hooks[0]!(input), canUseTool: args.options.canUseTool };
  }
  const ask = { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: reason } };

  it.each(["acceptEdits", "auto"] as const)("%s: the hook asks and the callback waits for the user", async permissionMode => {
    const { matcher, hook, canUseTool, events } = setup({ permissionMode }, "allow");
    expect(matcher.matcher).toBe("Bash");
    expect(await hook()).toEqual(ask);
    expect(await canUseTool("Bash", bash.tool_input, {})).toMatchObject({ behavior: "allow" });
    expect(events).toEqual([expect.objectContaining({ type: "approval_request", details: { decisionReason: reason } })]);
  });

  it("denies when the user says no", async () => {
    const { canUseTool } = setup({ permissionMode: "acceptEdits" }, "deny");
    expect(await canUseTool("Bash", bash.tool_input, {})).toMatchObject({ behavior: "deny" });
  });

  it("leaves ordinary commands to run", async () => {
    const { hook, canUseTool, events } = setup({ permissionMode: "acceptEdits" });
    expect(await hook({ tool_name: "Bash", tool_input: { command: "npm test" } })).toEqual({ continue: true });
    expect(await canUseTool("Bash", { command: "npm test" }, {})).toMatchObject({ behavior: "allow" });
    expect(events).toEqual([]);
  });

  it.each(["default", "plan", "dontAsk", "bypassPermissions"] as const)("%s: the hook stays out of it", async permissionMode => {
    expect(await setup({ permissionMode }).hook()).toEqual({ continue: true });
  });

  it("default asks as before, without a reason of ours; bypass does not ask", async () => {
    const asked = setup({ permissionMode: "default" }, "allow");
    await asked.canUseTool("Bash", bash.tool_input, {});
    expect(asked.events).toHaveLength(1);
    expect(asked.events[0]).not.toHaveProperty("details");
    const bypass = setup({ permissionMode: "bypassPermissions" });
    expect(await bypass.canUseTool("Bash", bash.tool_input, {})).toMatchObject({ behavior: "allow" });
    expect(bypass.events).toEqual([]);
  });

  it("follows a mode switched while running", async () => {
    const { request, hook } = setup({ permissionMode: "default" });
    request.permissionMode = "acceptEdits";
    expect(await hook()).toEqual(ask);
  });

  it("adds no hook to a conversation without a project", () => {
    const args = createSdkQueryArgs({ id: "r", prompt: "p", tools: [] }, "p", {}, undefined, undefined, "/tmp/x");
    expect(args.options.hooks).toBeUndefined();
  });
});

describe("pasted images", () => {
  const request: ClaudeTurnRequest = { id: "r", prompt: "看图", tools: [], images: [{ path: "/nowhere/paste-1.png" }] };

  it("reports an unusable image and never starts the model", async () => {
    const query = vi.fn<ClaudeQueryFunction>(() => messages([]));
    const events: ClaudeAgentEvent[] = [];
    await runTurn(request, event => { events.push(event); }, { query, attachmentsRoot: "/nowhere" });
    expect(events).toEqual([expect.objectContaining({ type: "error", message: expect.stringContaining("图片 paste-1.png") })]);
    expect(query).not.toHaveBeenCalled();
  });

  it("sends image blocks ahead of the text", async () => {
    const root = mkdtempSync(join(tmpdir(), "runner-images-"));
    writeFileSync(join(root, "paste-1.png"), Buffer.from("\x89PNG\r\n\x1a\n-", "latin1"));
    const seen: unknown[] = [];
    const query: ClaudeQueryFunction = args => (async function* () {
      for await (const message of args.prompt as AsyncIterable<{ message: { content: unknown } }>) {
        seen.push(message.message.content);
        yield { type: "result", subtype: "success", result: "" };
      }
    })();
    await runTurn({ ...request, images: [{ path: join(root, "paste-1.png") }] }, () => undefined, { query, attachmentsRoot: root });
    rmSync(root, { recursive: true, force: true });
    expect(seen).toEqual([[expect.objectContaining({ type: "image" }), { type: "text", text: "看图" }]]);
  });
});

it("applies raw SDK defaults without changing application-owned fields", () => {
  const sandbox = { enabled: true };
  const thinking = { type: "adaptive" };
  const request: ClaudeTurnRequest = { ...baseRequest, model: "chosen", permissionMode: "default",
    sdkOptions: { sandbox, thinking, debug:true, permissionMode:"bypassPermissions", cwd:"/other",
      model:"other", tools:["Bash"], allowedTools:["Bash"], resume:"other", env:{SECRET:"bad"},
      allowDangerouslySkipPermissions:true, extraArgs:{}, settings:{}, executable:"other", mcpServers:{} } };
  const { options } = createSdkQueryArgs(request, "hello");
  expect(options).toMatchObject({ sandbox, thinking, debug:true, model:"chosen", cwd:"/workspace",
    permissionMode:"default", allowedTools:["Read"] });
  for (const key of ["tools","resume","allowDangerouslySkipPermissions","extraArgs","settings","executable","mcpServers"]) {
    expect(options[key]).toBeUndefined();
  }
  expect(options.env?.SECRET).not.toBe("bad");
  expect(createSdkQueryArgs({...request, debug:false, thinking:{type:"disabled"}, sandbox:{enabled:false}}, "hello").options)
    .toMatchObject({ debug:false, thinking:{type:"disabled"}, sandbox:{enabled:false} });
  expect(createSdkQueryArgs({...request, permissionMode:"plan", tools:["Read"]}, "hello").options)
    .toMatchObject({permissionMode:"plan", tools:["Read"]});
  expect(createSdkQueryArgs({...request, permissionMode:"plan"}, "hello").options.sandbox).toBeUndefined();
});

it("limits isolated web research to explicitly enabled public web tools", async () => {
  const request = { ...baseRequest, cwd: undefined, tools: [], publicWebTools: ["WebSearch", "WebFetch", "Bash", "Read"],
    disallowedTools: ["WebFetch"], allowedTools: ["Bash"] };
  const { options } = createSdkQueryArgs(request, "研究", {}, undefined, undefined, "/tmp/research");
  expect(options).toMatchObject({ tools: ["WebSearch"], allowedTools: ["WebSearch"], mcpServers: {}, strictMcpConfig: true,
    settingSources: [], persistSession: false });
  expect(await options.canUseTool("WebSearch", {})).toMatchObject({behavior:"allow"});
  for (const name of ["WebFetch","Read","Write","Bash","mcp__trade"]) {
    expect(await options.canUseTool(name, {})).toMatchObject({behavior:"deny"});
  }
});
