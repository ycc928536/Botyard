import { mkdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ClaudeTurnRequest, PermissionMode, SidecarCommand, SidecarEnvelope } from "@app/protocol";
import type { Query as SdkQuery } from "@anthropic-ai/claude-agent-sdk";

import { createAsyncInput } from "./asyncInput.js";
import { RunManager, type ClaudeQuery } from "./runManager.js";
import type { ClaudeQueryFunction } from "./runner.js";

const request: ClaudeTurnRequest = {
  id: "request-1",
  prompt: "initial prompt",
  cwd: "/workspace",
};

const initialUserMessageId = "11111111-1111-4111-8111-111111111111";
const secondUserMessageId = "22222222-2222-4222-8222-222222222222";
const thirdUserMessageId = "33333333-3333-4333-8333-333333333333";

function startCommand(runId = "run-1"): Extract<SidecarCommand, { type: "start" }> {
  return { type: "start", runId, request, userMessageId: initialUserMessageId };
}

function promptCommand(prompt: string, userMessageId: string): Extract<SidecarCommand, { type: "prompt" }> {
  return { type: "prompt", runId: "run-1", prompt, userMessageId };
}

function controllableQuery(): {
  query: ClaudeQuery;
  emit: (message: unknown) => void;
  close: () => void;
  interrupt: ReturnType<typeof vi.fn>;
  setPermissionMode: ReturnType<typeof vi.fn>;
  setModel: ReturnType<typeof vi.fn>;
  setMaxThinkingTokens: ReturnType<typeof vi.fn>;
  rewindFiles: ReturnType<typeof vi.fn>;
  initializationResult: ReturnType<typeof vi.fn>;
  supportedModels: ReturnType<typeof vi.fn>;
  supportedCommands: ReturnType<typeof vi.fn>;
  mcpServerStatus: ReturnType<typeof vi.fn>;
  accountInfo: ReturnType<typeof vi.fn>;
} {
  const output = createAsyncInput<unknown>();
  const interrupt = vi.fn();
  const setPermissionMode = vi.fn();
  const setModel = vi.fn();
  const setMaxThinkingTokens = vi.fn();
  const rewindFiles = vi.fn();
  const initializationResult = vi.fn();
  const supportedModels = vi.fn();
  const supportedCommands = vi.fn();
  const mcpServerStatus = vi.fn();
  const accountInfo = vi.fn();
  return {
    query: {
      [Symbol.asyncIterator]: () => output[Symbol.asyncIterator](),
      interrupt,
      setPermissionMode,
      setModel,
      setMaxThinkingTokens,
      rewindFiles,
      initializationResult,
      supportedModels,
      supportedCommands,
      mcpServerStatus,
      accountInfo,
    } as ClaudeQuery & Pick<
      SdkQuery,
      | "setPermissionMode"
      | "setModel"
      | "setMaxThinkingTokens"
      | "rewindFiles"
      | "initializationResult"
      | "supportedModels"
      | "supportedCommands"
      | "mcpServerStatus"
      | "accountInfo"
    >,
    emit: output.push,
    close: output.close,
    interrupt,
    setPermissionMode,
    setModel,
    setMaxThinkingTokens,
    rewindFiles,
    initializationResult,
    supportedModels,
    supportedCommands,
    mcpServerStatus,
    accountInfo,
  };
}

async function waitFor(expectation: () => void): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      expectation();
      return;
    } catch {
      await Promise.resolve();
    }
  }
  expectation();
}

describe("RunManager", () => {
  it("starts a Query with the initial prompt as an SDK user-message iterable", async () => {
    const controlled = controllableQuery();
    const query = vi.fn<ClaudeQueryFunction>(() => controlled.query);
    const manager = new RunManager({ query });

    await manager.handle(startCommand());

    const args = query.mock.calls[0]?.[0];
    if (!args || typeof args.prompt === "string") {
      throw new Error("Expected Query to receive streaming input");
    }
    expect(args.options).toMatchObject({ includePartialMessages: true, cwd: "/workspace" });
    const iterator = args.prompt[Symbol.asyncIterator]();
    await expect(iterator.next()).resolves.toEqual({
      value: {
        type: "user",
        message: { role: "user", content: "initial prompt" },
        parent_tool_use_id: null,
        uuid: initialUserMessageId,
      },
      done: false,
    });

    controlled.close();
  });

  it("attaches the sidecar-local Codebench SDK MCP server and audit hooks", async () => {
    const controlled = controllableQuery();
    const query = vi.fn<ClaudeQueryFunction>(() => controlled.query);
    const manager = new RunManager({ query, verificationScripts: { unit: ["pnpm", "test"] } });

    await manager.handle(startCommand());

    const options = query.mock.calls[0]?.[0]?.options;
    expect(options?.mcpServers).toMatchObject({
      codebench: { type: "sdk", name: "codebench", instance: expect.anything() },
    });
    expect(options?.hooks).toMatchObject({
      SessionStart: expect.any(Array),
      PreToolUse: expect.any(Array),
      PostToolUseFailure: expect.any(Array),
    });
    controlled.close();
  });

  it("mounts bot_memory and bot_item only for a bot home inside the bots root", async () => {
    const { mkdtemp, mkdir } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const root = await mkdtemp(path.join(tmpdir(), "bots-root-"));
    const home = path.join(root, "bot-1");
    await mkdir(home);
    vi.stubEnv("AGENTMATRIX_BOTS_ROOT", root);
    try {
      const controlled = controllableQuery();
      const query = vi.fn<ClaudeQueryFunction>(() => controlled.query);
      const manager = new RunManager({ query });
      await manager.handle({ ...startCommand(), request: { ...request, botHome: home } });
      const options = query.mock.calls[0]?.[0]?.options;
      expect(options?.mcpServers).toMatchObject({ bot_memory: { type: "sdk" }, bot_item: { type: "sdk" } });
      expect(options?.allowedTools).toEqual(expect.arrayContaining(["mcp__bot_memory", "mcp__bot_item"]));
      controlled.close();

      const refused = vi.fn<ClaudeQueryFunction>(() => controllableQuery().query);
      const events: SidecarEnvelope[] = [];
      const guarded = new RunManager({ query: refused, emit: (envelope) => { events.push(envelope); } });
      await guarded.handle({ ...startCommand("run-2"), request: { ...request, botHome: "/etc" } });
      expect(refused).not.toHaveBeenCalled();
      expect(JSON.stringify(events)).toContain("Bot");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("appends later prompts to the active run in order", async () => {
    const controlled = controllableQuery();
    let input: AsyncIterable<unknown> | undefined;
    const manager = new RunManager({
      query: (args) => {
        if (typeof args.prompt === "string") {
          throw new Error("Expected Query to receive streaming input");
        }
        input = args.prompt;
        return controlled.query;
      },
    });

    await manager.handle(startCommand());
    await manager.handle(promptCommand("second", secondUserMessageId));
    await manager.handle(promptCommand("third", thirdUserMessageId));

    const iterator = input?.[Symbol.asyncIterator]();
    await expect(iterator?.next()).resolves.toMatchObject({ value: { uuid: initialUserMessageId, message: { content: "initial prompt" } } });
    await expect(iterator?.next()).resolves.toMatchObject({ value: { uuid: secondUserMessageId, message: { content: "second" } } });
    await expect(iterator?.next()).resolves.toMatchObject({ value: { uuid: thirdUserMessageId, message: { content: "third" } } });

    controlled.close();
  });

  it("emits mapped SDK messages in sidecar envelopes", async () => {
    const controlled = controllableQuery();
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({
      query: () => controlled.query,
      emit: (envelope) => {
        envelopes.push(envelope);
      },
    });

    await manager.handle(startCommand());
    controlled.emit({ type: "system", session_id: "session-1" });

    await waitFor(() => {
      expect(envelopes).toContainEqual({
        type: "event",
        runId: "run-1",
        event: { type: "session_start", sessionId: "session-1", requestId: "request-1" },
      });
    });

    controlled.close();
  });

  it("tags sub-agent text and still emits the main reply", async () => {
    const controlled = controllableQuery();
    const texts: unknown[] = [];
    const manager = new RunManager({
      query: () => controlled.query,
      emit: (envelope) => {
        if (envelope.type === "event" && envelope.event.type === "text_delta") texts.push([envelope.event.text, envelope.event.parentToolUseId]);
      },
    });
    const command = startCommand();
    await manager.handle({ ...command, request: { ...command.request, forwardSubagentText: true } });
    controlled.emit({ type: "assistant", session_id: "s", parent_tool_use_id: "task-1", message: { content: [{ type: "text", text: "子结论" }] } });
    controlled.emit({ type: "assistant", session_id: "s", parent_tool_use_id: null, message: { content: [{ type: "text", text: "主回复" }] } });

    await waitFor(() => {
      expect(texts).toEqual([["子结论", "task-1"], ["主回复", undefined]]);
    });
    controlled.close();
  });

  it("loads a bot's skills as a plugin, and says so when it cannot", async () => {
    const agentmatrix = path.join(homedir(), ".agentmatrix");
    const botHome = path.join(agentmatrix, "bots", "arch");
    await mkdir(path.join(botHome, "skills", "adr"), { recursive: true });
    await writeFile(path.join(botHome, "skills", "adr", "SKILL.md"), "---\nname: adr\ndescription: 决策记录\n---\n");
    async function start(patch: Partial<ClaudeTurnRequest> = {}) {
      const controlled = controllableQuery();
      let options: Record<string, any> = {};
      const envelopes: SidecarEnvelope[] = [];
      const manager = new RunManager({ query: args => { options = args.options as never; return controlled.query; }, emit: e => void envelopes.push(e) });
      await manager.handle({ ...startCommand(), request: { ...request, botHome, ...patch } });
      await manager.handle({ type: "shutdown" });
      controlled.close();
      const warnings = envelopes.flatMap(e => e.type === "event" && e.event.type === "sdk_message" && e.event.messageType === "skills_warning" ? [e.event.payload] : []);
      return { plugins: (options.plugins ?? []) as { path: string }[], warnings };
    }

    expect((await start()).plugins.map(item => path.basename(item.path))).toEqual(["bot-arch"]);
    expect((await start({ botHome: undefined, bundledSkills: ["debugging"] })).plugins.map(item => path.basename(item.path)))
      .toEqual([expect.stringMatching(/^botyard-[0-9a-f]{12}$/)]);
    // Read-only turns stay as they were.
    expect((await start({ permissionMode: "plan", sdkOptions: { strictMcpConfig: true } })).plugins).toEqual([]);

    await rm(path.join(agentmatrix, "skill-packs"), { recursive: true });
    await writeFile(path.join(agentmatrix, "skill-packs"), "blocked");
    const failed = await start();
    expect(failed.plugins).toEqual([]);
    expect(failed.warnings).toEqual([{ message: expect.stringContaining("技能没有加载：") }]);
  });

  it("fails the start when the message's own image cannot be read", async () => {
    const envelopes: SidecarEnvelope[] = [];
    const query = vi.fn(() => controllableQuery().query);
    const manager = new RunManager({ query, emit: e => void envelopes.push(e), attachmentsRoot: "/nowhere" });
    await manager.handle({ ...startCommand(), request: { ...request, images: [{ path: "/nowhere/paste-1.png" }] } });
    expect(query).not.toHaveBeenCalled();
    expect(JSON.stringify(envelopes)).toContain("图片 paste-1.png");
  });

  it("keeps both the risky-command hook and the audit hooks", async () => {
    let hooks: Record<string, Array<{ matcher?: string }>> | undefined;
    const manager = new RunManager({ query: args => { hooks = args.options.hooks as typeof hooks; return controllableQuery().query; } });
    await manager.handle(startCommand());
    expect(hooks!.PreToolUse!.map(item => item.matcher)).toEqual(["Bash", undefined]);
    expect(Object.keys(hooks!).sort()).toEqual(["PostToolUse", "PostToolUseFailure", "PreToolUse", "SessionEnd", "SessionStart"]);
  });

  it("keeps Query controls available until the stream completes", async () => {
    const controlled = controllableQuery();
    const manager = new RunManager({ query: () => controlled.query });

    await manager.handle(startCommand());
    await manager.handle({ type: "control", runId: "run-1", requestId: "control-1", action: "interrupt" });

    expect(controlled.interrupt).toHaveBeenCalledOnce();
    expect(manager.hasRun("run-1")).toBe(true);
    controlled.close();
  });

  it("closes streaming input on interrupt and force-closes a hanging query after grace period", async () => {
    vi.useFakeTimers();
    try {
      const controlled = controllableQuery();
      const closeQuery = vi.fn(() => controlled.close());
      controlled.query.close = closeQuery;
      let input: AsyncIterable<unknown> | undefined;
      const manager = new RunManager({
        query: (args) => {
          if (typeof args.prompt === "string") throw new Error("Expected streaming input");
          input = args.prompt;
          return controlled.query;
        },
      });

      await manager.handle(startCommand());
      const iterator = input![Symbol.asyncIterator]();
      await expect(iterator.next()).resolves.toMatchObject({ done: false });

      await manager.handle({ type: "control", runId: "run-1", requestId: "control-1", action: "interrupt" });
      await expect(iterator.next()).resolves.toEqual({ value: undefined, done: true });
      expect(closeQuery).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1_500);
      expect(closeQuery).toHaveBeenCalledOnce();
      await waitFor(() => expect(manager.hasRun("run-1")).toBe(false));
    } finally {
      vi.useRealTimers();
    }
  });

  it("converts a rejected interrupt into a control error envelope", async () => {
    const controlled = controllableQuery();
    controlled.interrupt.mockRejectedValueOnce(new Error("interrupt failed"));
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({
      query: () => controlled.query,
      emit: (envelope) => {
        envelopes.push(envelope);
      },
    });

    await manager.handle(startCommand());
    await expect(manager.handle({ type: "control", runId: "run-1", requestId: "control-1", action: "interrupt" })).resolves.toBeUndefined();

    expect(envelopes).toContainEqual({
      type: "control_error",
      runId: "run-1",
      requestId: "control-1",
      action: "interrupt",
      message: "interrupt failed",
    });
    controlled.close();
  });

  it("sets the permission mode from a valid control payload", async () => {
    const controlled = controllableQuery();
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({ query: () => controlled.query, emit: (envelope) => void envelopes.push(envelope) });

    await manager.handle(startCommand());
    await manager.handle(controlCommand("set_permission_mode", { mode: "acceptEdits" }));

    expect(controlled.setPermissionMode).toHaveBeenCalledWith("acceptEdits" satisfies PermissionMode);
    expect(envelopes).toContainEqual(controlResult("set_permission_mode"));
    controlled.close();
  });

  it("applies a mid-run permission switch to the approval callback too", async () => {
    const controlled = controllableQuery();
    let options: Parameters<ClaudeQueryFunction>[0]["options"];
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({ query: args => { options = args.options; return controlled.query; }, emit: e => void envelopes.push(e) });
    const asked = () => envelopes.filter(e => e.type === "event" && e.event.type === "approval_request").length;
    await manager.handle({ ...startCommand(), request: { ...request, permissionMode: "default" } });

    await manager.handle(controlCommand("set_permission_mode", { mode: "bypassPermissions" }));
    // The SDK refuses bypass on a run that did not start with it; the callback approves instead.
    expect(controlled.setPermissionMode).toHaveBeenLastCalledWith("default");
    await expect(options!.canUseTool("Write", {})).resolves.toMatchObject({ behavior: "allow" });
    expect(asked()).toBe(0);

    await manager.handle(controlCommand("set_permission_mode", { mode: "dontAsk" }));
    expect(controlled.setPermissionMode).toHaveBeenLastCalledWith("dontAsk");
    await expect(options!.canUseTool("Write", {})).resolves.toMatchObject({ behavior: "deny", message: expect.stringContaining("不询问") });
    expect(asked()).toBe(0);

    await manager.handle(controlCommand("set_permission_mode", { mode: "default" }));
    void options!.canUseTool("Write", {});
    await vi.waitFor(() => expect(asked()).toBe(1));
    await manager.handle({ type: "shutdown" });
    controlled.close();
  });

  it("rejects malformed permission mode control payloads", async () => {
    const controlled = controllableQuery();
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({ query: () => controlled.query, emit: (envelope) => void envelopes.push(envelope) });

    await manager.handle(startCommand());
    await expect(manager.handle(controlCommand("set_permission_mode", { mode: "unsafe" }))).resolves.toBeUndefined();

    expect(controlled.setPermissionMode).not.toHaveBeenCalled();
    expect(envelopes).toContainEqual(controlError("set_permission_mode", "Invalid set_permission_mode payload"));
    controlled.close();
  });

  it("sets the model from a valid control payload", async () => {
    const controlled = controllableQuery();
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({ query: () => controlled.query, emit: (envelope) => void envelopes.push(envelope) });

    await manager.handle(startCommand());
    await manager.handle(controlCommand("set_model", { model: "claude-sonnet" }));

    expect(controlled.setModel).toHaveBeenCalledWith("claude-sonnet");
    expect(envelopes).toContainEqual(controlResult("set_model"));
    controlled.close();
  });

  it("rejects malformed model control payloads", async () => {
    const controlled = controllableQuery();
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({ query: () => controlled.query, emit: (envelope) => void envelopes.push(envelope) });

    await manager.handle(startCommand());
    await manager.handle(controlCommand("set_model", { model: 42 }));

    expect(controlled.setModel).not.toHaveBeenCalled();
    expect(envelopes).toContainEqual(controlError("set_model", "Invalid set_model payload"));
    controlled.close();
  });

  it("sets the maximum thinking tokens and display mode from a valid payload", async () => {
    const controlled = controllableQuery();
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({ query: () => controlled.query, emit: (envelope) => void envelopes.push(envelope) });

    await manager.handle(startCommand());
    await manager.handle(controlCommand("set_max_thinking_tokens", { maxThinkingTokens: 2048, thinkingDisplay: "summarized" }));

    expect(controlled.setMaxThinkingTokens).toHaveBeenCalledWith(2048, "summarized");
    expect(envelopes).toContainEqual(controlResult("set_max_thinking_tokens"));
    controlled.close();
  });

  it("rejects malformed maximum thinking token payloads", async () => {
    const controlled = controllableQuery();
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({ query: () => controlled.query, emit: (envelope) => void envelopes.push(envelope) });

    await manager.handle(startCommand());
    await manager.handle(controlCommand("set_max_thinking_tokens", { maxThinkingTokens: null, thinkingDisplay: "full" }));

    expect(controlled.setMaxThinkingTokens).not.toHaveBeenCalled();
    expect(envelopes).toContainEqual(controlError("set_max_thinking_tokens", "Invalid set_max_thinking_tokens payload"));
    controlled.close();
  });

  it("rejects checkpoint rewind when file checkpointing is disabled", async () => {
    const controlled = controllableQuery();
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({ query: () => controlled.query, emit: (envelope) => void envelopes.push(envelope) });

    await manager.handle(startCommand());
    await manager.handle(controlCommand("rewind_preview", { userMessageId: secondUserMessageId }));

    expect(controlled.rewindFiles).not.toHaveBeenCalled();
    expect(envelopes).toContainEqual(controlError("rewind_preview", "File checkpointing is not enabled for this run"));
    controlled.close();
  });

  it("returns JSON-safe results for checkpoint rewind preview and apply", async () => {
    const controlled = controllableQuery();
    controlled.rewindFiles
      .mockResolvedValueOnce({ canRewind: true, filesChanged: ["a.ts"] })
      .mockResolvedValueOnce({ canRewind: true, filesChanged: ["a.ts"], insertions: 1 });
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({ query: () => controlled.query, emit: (envelope) => void envelopes.push(envelope) });

    await manager.handle({ ...startCommand(), request: { ...request, enableFileCheckpointing: true } });
    await manager.handle(controlCommand("rewind_preview", { userMessageId: secondUserMessageId }));
    await manager.handle(controlCommand("rewind_apply", { userMessageId: secondUserMessageId }));

    expect(controlled.rewindFiles).toHaveBeenNthCalledWith(1, secondUserMessageId, { dryRun: true });
    expect(controlled.rewindFiles).toHaveBeenNthCalledWith(2, secondUserMessageId);
    expect(envelopes).toContainEqual(controlResult("rewind_preview", { canRewind: true, filesChanged: ["a.ts"] }));
    expect(envelopes).toContainEqual(controlResult("rewind_apply", { canRewind: true, filesChanged: ["a.ts"], insertions: 1 }));
    controlled.close();
  });

  it("rejects checkpoint rewind payloads without a UUID", async () => {
    const controlled = controllableQuery();
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({ query: () => controlled.query, emit: (envelope) => void envelopes.push(envelope) });

    await manager.handle({ ...startCommand(), request: { ...request, enableFileCheckpointing: true } });
    await manager.handle(controlCommand("rewind_apply", { userMessageId: "not-a-uuid" }));

    expect(controlled.rewindFiles).not.toHaveBeenCalled();
    expect(envelopes).toContainEqual(controlError("rewind_apply", "Invalid rewind_apply payload"));
    controlled.close();
  });

  it("returns JSON-safe diagnostics from an active run", async () => {
    const controlled = controllableQuery();
    controlled.initializationResult.mockResolvedValue({ initialized: true });
    controlled.supportedModels.mockResolvedValue([{ value: "claude-sonnet" }]);
    controlled.supportedCommands.mockResolvedValue([{ name: "/help" }]);
    controlled.mcpServerStatus.mockResolvedValue([{ name: "github", status: "connected" }]);
    controlled.accountInfo.mockResolvedValue({ email: "user@example.test" });
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({ query: () => controlled.query, emit: (envelope) => void envelopes.push(envelope) });

    await manager.handle(startCommand());
    await manager.handle(controlCommand("inspect"));

    expect(envelopes).toContainEqual(controlResult("inspect", {
      initializationResult: { initialized: true },
      supportedModels: [{ value: "claude-sonnet" }],
      supportedCommands: [{ name: "/help" }],
      mcpServerStatus: [{ name: "github", status: "connected" }],
      accountInfo: { email: "user@example.test" },
    }));
    controlled.close();
  });

  it("inspects without an active run using a temporary streaming Query", async () => {
    const controlled = controllableQuery();
    controlled.initializationResult.mockResolvedValue({ initialized: true });
    controlled.supportedModels.mockResolvedValue([{ value: "claude-sonnet" }]);
    controlled.supportedCommands.mockResolvedValue([{ name: "/help" }]);
    controlled.mcpServerStatus.mockResolvedValue([]);
    controlled.accountInfo.mockResolvedValue({ email: "user@example.test" });
    const envelopes: SidecarEnvelope[] = [];
    const query = vi.fn<ClaudeQueryFunction>(() => controlled.query);
    const manager = new RunManager({ query, emit: (envelope) => void envelopes.push(envelope) });

    await manager.handle({
      type: "control",
      runId: "missing",
      requestId: "control-1",
      action: "inspect",
      payload: { request: { prompt: "Inspect workspace", cwd: "/diagnostics", model: "claude-sonnet" } },
    });

    const args = query.mock.calls[0]?.[0];
    expect(args?.options).toMatchObject({ cwd: "/diagnostics", model: "claude-sonnet", includePartialMessages: true });
    expect(args && typeof args.prompt).not.toBe("string");
    expect(controlled.interrupt).toHaveBeenCalledOnce();
    expect(manager.hasRun("missing")).toBe(false);
    expect(envelopes).toContainEqual(controlResultFor("missing", "inspect", {
      initializationResult: { initialized: true },
      supportedModels: [{ value: "claude-sonnet" }],
      supportedCommands: [{ name: "/help" }],
      mcpServerStatus: [],
      accountInfo: { email: "user@example.test" },
    }));
  });

  it("reports missing-run inspection without a diagnostic request as a control error", async () => {
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({ emit: (envelope) => void envelopes.push(envelope) });

    await expect(manager.handle({ type: "control", runId: "missing", requestId: "control-1", action: "inspect" })).resolves.toBeUndefined();

    expect(envelopes).toContainEqual(controlErrorFor("missing", "inspect", "Invalid inspect payload"));
  });

  it("cleans up a temporary diagnostic Query when inspection fails", async () => {
    const controlled = controllableQuery();
    controlled.supportedModels.mockRejectedValueOnce(new Error("models unavailable"));
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({ query: () => controlled.query, emit: (envelope) => void envelopes.push(envelope) });

    await manager.handle({
      type: "control",
      runId: "missing",
      requestId: "control-1",
      action: "inspect",
      payload: { request: { prompt: "Inspect workspace" } },
    });

    expect(controlled.interrupt).toHaveBeenCalledOnce();
    expect(manager.hasRun("missing")).toBe(false);
    expect(envelopes).toContainEqual(controlErrorFor("missing", "inspect", "models unavailable"));
  });

  it("reports temporary Query cleanup failures without emitting an inspection result", async () => {
    const controlled = controllableQuery();
    controlled.initializationResult.mockResolvedValue({ initialized: true });
    controlled.supportedModels.mockResolvedValue([]);
    controlled.supportedCommands.mockResolvedValue([]);
    controlled.mcpServerStatus.mockResolvedValue([]);
    controlled.accountInfo.mockResolvedValue({});
    controlled.interrupt.mockRejectedValueOnce(new Error("diagnostic cleanup failed"));
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({ query: () => controlled.query, emit: (envelope) => void envelopes.push(envelope) });

    await manager.handle({
      type: "control",
      runId: "missing",
      requestId: "control-1",
      action: "inspect",
      payload: { request: { prompt: "Inspect workspace" } },
    });

    expect(envelopes).toContainEqual(controlErrorFor("missing", "inspect", "diagnostic cleanup failed"));
    expect(envelopes).not.toContainEqual(expect.objectContaining({ type: "control_result", action: "inspect" }));
  });

  it("converts SDK control failures into control error envelopes", async () => {
    const controlled = controllableQuery();
    controlled.setModel.mockRejectedValueOnce(new Error("model change failed"));
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({ query: () => controlled.query, emit: (envelope) => void envelopes.push(envelope) });

    await manager.handle(startCommand());
    await expect(manager.handle(controlCommand("set_model", { model: "claude-sonnet" }))).resolves.toBeUndefined();

    expect(envelopes).toContainEqual(controlError("set_model", "model change failed"));
    controlled.close();
  });

  it("rejects invalid user-message IDs before creating a Query", async () => {
    const query = vi.fn<ClaudeQueryFunction>(() => controllableQuery().query);
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({
      query,
      emit: (envelope) => {
        envelopes.push(envelope);
      },
    });

    await expect(manager.handle({ ...startCommand(), userMessageId: "not-a-uuid" })).resolves.toBeUndefined();

    expect(query).not.toHaveBeenCalled();
    expect(envelopes).toContainEqual({
      type: "event",
      runId: "run-1",
      event: {
        type: "error",
        message: "Invalid user message ID: expected a UUID",
        code: "invalid_user_message_id",
      },
    });
  });

  it("reports a duplicate start without rejecting the command loop", async () => {
    const controlled = controllableQuery();
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({
      query: () => controlled.query,
      emit: (envelope) => {
        envelopes.push(envelope);
      },
    });

    await manager.handle(startCommand());
    await expect(manager.handle(startCommand())).resolves.toBeUndefined();

    expect(envelopes).toContainEqual(commandError("run-1", "Run run-1 already exists"));
    controlled.close();
  });

  it("reports Query construction failures without rejecting the command loop", async () => {
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({
      query: () => {
        throw new Error("SDK unavailable");
      },
      emit: (envelope) => {
        envelopes.push(envelope);
      },
    });

    await expect(manager.handle(startCommand())).resolves.toBeUndefined();

    expect(envelopes).toContainEqual(commandError("run-1", "SDK unavailable"));
  });

  it("reports prompts for missing runs without rejecting the command loop", async () => {
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({
      emit: (envelope) => {
        envelopes.push(envelope);
      },
    });

    await expect(manager.handle(promptCommand("later", secondUserMessageId))).resolves.toBeUndefined();

    expect(envelopes).toContainEqual(commandError("run-1", "Unknown active run run-1"));
  });

  it("cleans up a detached drain when the envelope sink rejects", async () => {
    const controlled = controllableQuery();
    const manager = new RunManager({
      query: () => controlled.query,
      emit: () => Promise.reject(new Error("sink unavailable")),
    });

    await manager.handle(startCommand());
    controlled.emit({ type: "system", session_id: "session-1" });

    await waitFor(() => expect(manager.hasRun("run-1")).toBe(false));
  });

  it("closes input and removes a run after its stream completes", async () => {
    const controlled = controllableQuery();
    let input: AsyncIterable<unknown> | undefined;
    const manager = new RunManager({
      query: (args) => {
        if (typeof args.prompt === "string") {
          throw new Error("Expected Query to receive streaming input");
        }
        input = args.prompt;
        return controlled.query;
      },
    });

    await manager.handle(startCommand());
    controlled.close();
    await waitFor(() => expect(manager.hasRun("run-1")).toBe(false));

    const iterator = input?.[Symbol.asyncIterator]();
    await expect(iterator?.next()).resolves.toMatchObject({ value: { uuid: initialUserMessageId }, done: false });
    await expect(iterator?.next()).resolves.toEqual({ value: undefined, done: true });
  });
});

function commandError(runId: string, message: string): SidecarEnvelope {
  return {
    type: "event",
    runId,
    event: { type: "error", message, code: "sidecar_command_error" },
  };
}

function controlCommand(
  action: Extract<SidecarCommand, { type: "control" }> ["action"],
  payload?: Extract<SidecarCommand, { type: "control" }> ["payload"],
): Extract<SidecarCommand, { type: "control" }> {
  return { type: "control", runId: "run-1", requestId: "control-1", action, ...(payload === undefined ? {} : { payload }) };
}

function controlResult(
  action: Extract<SidecarCommand, { type: "control" }> ["action"],
  result?: Extract<SidecarEnvelope, { type: "control_result" }> ["result"],
): SidecarEnvelope {
  return { type: "control_result", runId: "run-1", requestId: "control-1", action, ...(result === undefined ? {} : { result }) };
}

function controlError(
  action: Extract<SidecarCommand, { type: "control" }> ["action"],
  message: string,
): SidecarEnvelope {
  return { type: "control_error", runId: "run-1", requestId: "control-1", action, message };
}

function controlResultFor(
  runId: string,
  action: Extract<SidecarCommand, { type: "control" }> ["action"],
  result: Extract<SidecarEnvelope, { type: "control_result" }> ["result"],
): SidecarEnvelope {
  return { type: "control_result", runId, requestId: "control-1", action, result };
}

function controlErrorFor(
  runId: string,
  action: Extract<SidecarCommand, { type: "control" }> ["action"],
  message: string,
): SidecarEnvelope {
  return { type: "control_error", runId, requestId: "control-1", action, message };
}

describe("run lifetime", () => {
  it("releases the query after the last queued result even when SDK output stays open", async () => {
    const controlled = controllableQuery();
    const emitted: SidecarEnvelope[] = [];
    const manager = new RunManager({ query: () => controlled.query, emit: event => { emitted.push(event); } });
    await manager.handle(startCommand());
    await manager.handle(promptCommand("second", secondUserMessageId));
    controlled.emit({ type: "result", subtype: "success", result: "one" });
    await waitFor(() => expect(emitted).toHaveLength(1));
    expect(manager.hasRun("run-1")).toBe(true);
    controlled.emit({ type: "result", subtype: "error_during_execution", errors: ["failed"] });
    await waitFor(() => expect(manager.hasRun("run-1")).toBe(false));
    expect(emitted).toHaveLength(3);
    controlled.close();
  });

  it.each(["shutdown", "completion"])("denies waiting approvals on %s", async reason => {
    const controlled = controllableQuery();
    const query = vi.fn<ClaudeQueryFunction>(() => controlled.query);
    const events: SidecarEnvelope[] = [];
    const manager = new RunManager({ query, emit: event => { events.push(event); } });
    await manager.handle(startCommand());
    const permit = query.mock.calls[0]![0].options.canUseTool;
    const decision = permit("Edit", {});
    await waitFor(() => expect(events).toHaveLength(1));
    if (reason === "shutdown") await manager.handle({ type: "shutdown" });
    else controlled.close();
    await expect(decision).resolves.toMatchObject({ behavior: "deny" });
    controlled.close();
  });

  it("accepts decisions received synchronously during approval emission", async () => {
    const controlled = controllableQuery();
    const query = vi.fn<ClaudeQueryFunction>(() => controlled.query);
    const manager = new RunManager({ query, emit: async envelope => {
      if (envelope.type === "event" && envelope.event.type === "approval_request") {
        await manager.handle({ type: "approval_decision", runId: envelope.runId,
          approvalId: envelope.event.approvalId, behavior: "allow" });
      }
    } });
    await manager.handle(startCommand());
    await expect(query.mock.calls[0]![0].options.canUseTool("Edit", {})).resolves.toMatchObject({ behavior: "allow" });
    controlled.close();
  });
});

describe("project-free SDK isolation", () => {
  const chat: ClaudeTurnRequest = {
    id: "chat", prompt: "hello", tools: [], botHome: "/untrusted", systemPrompt: "助手背景与记忆",
    permissionMode: "bypassPermissions", sessionId: "project-session",
    mcpServers: { external: { type: "stdio", command: "external" } }, allowedTools: ["Bash"],
    settingSources: ["project"], additionalDirectories: ["/workspace"], skills: "all",
    sdkOptions: { strictMcpConfig: false, hooks: {}, cwd: "/workspace" },
    executableArgs: ["--debug"], enableFileCheckpointing: true
  };

  it("isolates concurrent chats, denies tools and ignores workspace overrides", async () => {
    const { existsSync } = await import("node:fs");
    const first = controllableQuery();
    const second = controllableQuery();
    const query = vi.fn<ClaudeQueryFunction>().mockReturnValueOnce(first.query).mockReturnValueOnce(second.query);
    const manager = new RunManager({ query });
    await manager.handle({ ...startCommand(), request: chat });
    await manager.handle({ ...startCommand("run-2"), request: chat });
    const options = query.mock.calls[0]![0].options;
    const other = query.mock.calls[1]![0].options;
    expect(options.cwd).not.toBe(other.cwd);
    expect(existsSync(options.cwd!)).toBe(true);
    expect(options).toMatchObject({
      tools: [], allowedTools: [], strictMcpConfig: true, settingSources: [], skills: [],
      persistSession: false, systemPrompt: chat.systemPrompt, permissionMode: "default"
    });
    expect(options.mcpServers).toEqual({});
    for (const key of ["executableArgs", "hooks", "resume", "additionalDirectories", "enableFileCheckpointing"]) {
      expect(options).not.toHaveProperty(key);
    }
    await expect(options.canUseTool("Bash", {})).resolves.toMatchObject({ behavior: "deny" });
    await manager.handle({ type: "control", action: "set_permission_mode", runId: "run-1", requestId: "c",
      payload: { mode: "bypassPermissions" } });
    expect(first.setPermissionMode).not.toHaveBeenCalled();
    first.close();
    await vi.waitFor(() => expect(existsSync(options.cwd!)).toBe(false));
    expect(existsSync(other.cwd!)).toBe(true);
    await manager.handle({ type: "shutdown" });
    expect(existsSync(other.cwd!)).toBe(false);
    second.close();
  });

  it("removes the temporary directory when SDK startup fails", async () => {
    const { existsSync } = await import("node:fs");
    const query = vi.fn<ClaudeQueryFunction>(() => { throw new Error("failed"); });
    await new RunManager({ query }).handle({ ...startCommand(), request: chat });
    expect(existsSync(query.mock.calls[0]![0].options.cwd!)).toBe(false);
  });
});

it("checks GLM authentication on the desktop streaming path", async () => {
  const controlled = controllableQuery();
  const query = vi.fn<ClaudeQueryFunction>(() => controlled.query);
  const emit = vi.fn();
  const manager = new RunManager({ query, emit });
  const glm = { ...request, baseUrl: "https://open.bigmodel.cn/api/anthropic", model: "glm-5.3" };
  await manager.handle({ ...startCommand(), request: glm });
  expect(query).not.toHaveBeenCalled();
  expect(JSON.stringify(emit.mock.calls)).toContain("未填写智谱");
  await manager.handle({ ...startCommand("retry"), request: { ...glm, apiKey: "fake-profile" } });
  expect(query.mock.calls[0][0].options.env?.ANTHROPIC_AUTH_TOKEN).toBe("fake-profile");
  controlled.emit({ type: "assistant", error: "authentication_failed" });
  await waitFor(() => expect(JSON.stringify(emit.mock.calls)).toContain("智谱认证失败"));
});

it("stops SDK API backoff only for an opted-in primary before work starts",async()=>{
  for(const phase of ["before","after","disabled"]){
    const controlled=controllableQuery();
    const emit=vi.fn();
    const close=vi.fn();
    controlled.query.close=close;
    const manager=new RunManager({query:()=>controlled.query,emit});
    await manager.handle({...startCommand(),request:{...request,fastFail:phase!=="disabled"}});
    if (phase==="after") controlled.emit({type:"assistant",message:{content:[{type:"text",text:"已开始"}]}});
    controlled.emit({type:"system",subtype:"api_retry",error_status:429,error:"rate_limit",session_id:"sid"});
    controlled.emit({type:"result",subtype:"success",result:"ok"});
    await waitFor(()=>expect(emit.mock.calls.some(([e])=>["error","result"].includes(e.event?.type))).toBe(true));
    expect(emit.mock.calls.at(-1)![0].event.type).toBe(phase==="before"?"error":"result");
    expect(close).toHaveBeenCalledTimes(phase==="before"?1:0);
    controlled.close();
  }
});

it("fast-fails on unreachable api_retry and typed assistant model_not_found, without tripping on ordinary text", async () => {
  // 1. Unreachable network api_retry (error_status: null, error: "unknown")
  const net = controllableQuery();
  const netClose = vi.fn();
  net.query.close = netClose;
  const netEmit = vi.fn();
  const netManager = new RunManager({ query: () => net.query, emit: netEmit });
  await netManager.handle({ ...startCommand("net"), request: { ...request, fastFail: true } });
  net.emit({ type: "system", subtype: "api_retry", error_status: null, error: "unknown", session_id: "s1" });
  await waitFor(() => expect(netEmit.mock.calls.some(([e]) => e.event?.type === "error")).toBe(true));
  expect(netClose).toHaveBeenCalledTimes(1);
  net.close();

  // 2. Typed assistant error frame (e.g. HTTP 400 invalid_request "模型配置不存在")
  const badModel = controllableQuery();
  const badClose = vi.fn();
  badModel.query.close = badClose;
  const badEmit = vi.fn();
  const badManager = new RunManager({ query: () => badModel.query, emit: badEmit });
  await badManager.handle({ ...startCommand("bad"), request: { ...request, fastFail: true } });
  badModel.emit({
    type: "assistant",
    error: "invalid_request",
    message: { content: [{ type: "text", text: "API Error: 400 模型配置不存在: glm-5.3" }] },
  });
  await waitFor(() => expect(badEmit.mock.calls.some(([e]) => e.event?.type === "error")).toBe(true));
  expect(badEmit.mock.calls.some(([e]) => e.event?.type === "text_delta")).toBe(false);
  expect(badEmit.mock.calls.at(-1)![0].event.message).toContain("model_not_found");
  expect(badClose).toHaveBeenCalledTimes(1);
  badModel.close();

  // 3. Ordinary assistant prose quoting an API error must NOT trigger fast-fail
  const prose = controllableQuery();
  const proseEmit = vi.fn();
  const proseManager = new RunManager({ query: () => prose.query, emit: proseEmit });
  await proseManager.handle({ ...startCommand("prose"), request: { ...request, fastFail: true } });
  prose.emit({
    type: "assistant",
    message: { content: [{ type: "text", text: "日志里出现了 API Error: 400 模型配置不存在" }] },
  });
  prose.emit({ type: "result", subtype: "success", result: "完成" });
  await waitFor(() => expect(proseEmit.mock.calls.some(([e]) => e.event?.type === "result")).toBe(true));
  expect(proseEmit.mock.calls.some(([e]) => e.event?.type === "error")).toBe(false);
  prose.close();
});

describe("a silent model", () => {
  const toolUse = { type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "make" } }] } };
  const toolResult = { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } };

  async function silentRun() {
    vi.useFakeTimers();
    const controlled = controllableQuery();
    const close = vi.fn();
    controlled.query.close = close;
    const query = vi.fn<ClaudeQueryFunction>(() => controlled.query);
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({ query, emit: envelope => { envelopes.push(envelope); }, stallTimeoutMs: 60_000 });
    await manager.handle(startCommand());
    const errors = () => envelopes.flatMap(item => item.type === "event" && item.event.type === "error" ? [item.event.message] : []);
    return { controlled, close, envelopes, manager, errors, canUseTool: query.mock.calls[0]![0].options.canUseTool };
  }
  afterEach(() => { vi.useRealTimers(); });

  it("is stopped with an explanation, and leaves no timer behind", async () => {
    const { controlled, close, manager, errors } = await silentRun();
    await vi.advanceTimersByTimeAsync(50_000);
    controlled.emit(toolUse);
    controlled.emit(toolResult);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(errors()).toEqual([]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(errors()).toEqual([expect.stringContaining("没有收到任何事件")]);
    expect(close).toHaveBeenCalledOnce();
    expect(manager.hasRun("run-1")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is not blamed for a long-running tool", async () => {
    const { controlled, manager, errors } = await silentRun();
    controlled.emit(toolUse);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(errors()).toEqual([]);
    controlled.emit(toolResult);
    controlled.emit({ type: "result", subtype: "success", result: "done" });
    await vi.advanceTimersByTimeAsync(0);
    expect(manager.hasRun("run-1")).toBe(false);
    expect(errors()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is not blamed while the user decides on an approval", async () => {
    const { envelopes, manager, errors, canUseTool } = await silentRun();
    const decision = canUseTool("Edit", {});
    await vi.advanceTimersByTimeAsync(600_000);
    expect(errors()).toEqual([]);
    const asked = envelopes.flatMap(item => item.type === "event" && item.event.type === "approval_request" ? [item.event.approvalId] : [])[0]!;
    await manager.handle({ type: "approval_decision", runId: "run-1", approvalId: asked, behavior: "allow" });
    await expect(decision).resolves.toMatchObject({ behavior: "allow" });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(errors()).toHaveLength(1);
  });
});
