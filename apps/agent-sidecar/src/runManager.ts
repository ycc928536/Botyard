import type {
  ClaudeAgentEvent,
  ListSkillsPayload,
  ClaudeApprovalDecision,
  ClaudeTurnRequest,
  InspectControlPayload,
  JsonValue,
  PermissionMode,
  RunControlAction,
  SidecarCommand,
  SidecarEnvelope,
} from "@app/protocol";
import { isBundledSkillId, isInspectControlPayload } from "@app/protocol";
import type { Query as SdkQuery } from "@anthropic-ai/claude-agent-sdk";
import type { UUID } from "crypto";

import { createAsyncInput, type AsyncInput } from "./asyncInput.js";
import { createBotMcp } from "./botMcp.js";
import { skillMarket } from "./skillMarket.js";
import { cancelAllInstalls } from "./skillInstall.js";
import { scanSkills } from "./skills.js";
import { applySkillPacks } from "./skillPacks.js";
import { loadChatImages, userMessage } from "./chatImages.js";
import { createCodebenchMcp, type VerificationScripts } from "./codebenchMcp.js";
import {
  checkProviderAuth,
  contextSnapshot,
  createSdkQueryArgs,
  importSdkQuery,
  isProjectFree,
  queryScope,
  mapSdkMessage,
  type ClaudeQuery,
  type ClaudeQueryFunction,
  type SDKUserMessage,
} from "./runner.js";

export type { ClaudeQuery } from "./runner.js";

export type RunManagerDependencies = {
  query?: ClaudeQueryFunction;
  emit?: (envelope: SidecarEnvelope) => void | Promise<void>;
  verificationScripts?: VerificationScripts;
  attachmentsRoot?: string;
  /** How long the model may stay silent before the run is stopped. */
  stallTimeoutMs?: number;
};

export type ApprovalBuffer = {
  close(): void;
  push(decision: ClaudeApprovalDecision): void;
  waitForDecision(approvalId: string): Promise<ClaudeApprovalDecision | undefined>;
};

type QueryControls = Pick<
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
>;

type ActiveRun = {
  scope: ReturnType<typeof queryScope>;
  id: string;
  request: ClaudeTurnRequest;
  input: AsyncInput<SDKUserMessage>;
  query: ClaudeQuery;
  approvals: ApprovalBuffer;
  pendingTurns: number;
  requestedApprovals: Set<string>;
  sessionId?: string;
  hasReceivedPartialText: boolean;
  startedWork?: boolean;
  emittedToolUseIds: Set<string>;
  /** Tools that started and have not returned; they may legitimately be silent for long. */
  activeToolUseIds: Set<string>;
  pendingToolInputs: Map<string, { json: string; name?: string }>;
  interruptCloseTimer?: ReturnType<typeof setTimeout>;
};

const INTERRUPT_CLOSE_GRACE_MS = 1_500;
const STALL_TIMEOUT_MS = 10 * 60 * 1_000;

export class RunManager {
  private readonly runs = new Map<string, ActiveRun>();
  private readonly query?: ClaudeQueryFunction;
  private readonly emit: (envelope: SidecarEnvelope) => void | Promise<void>;
  private readonly attachmentsRoot?: string;
  private readonly verificationScripts: VerificationScripts;
  private readonly stallTimeoutMs: number;

  constructor(dependencies: RunManagerDependencies = {}) {
    this.query = dependencies.query;
    this.emit = dependencies.emit ?? (() => undefined);
    this.verificationScripts = dependencies.verificationScripts ?? {};
    this.attachmentsRoot = dependencies.attachmentsRoot;
    this.stallTimeoutMs = dependencies.stallTimeoutMs ?? STALL_TIMEOUT_MS;
  }

  hasRun(runId: string): boolean {
    return this.runs.has(runId);
  }

  async handle(command: SidecarCommand): Promise<void> {
    try {
      switch (command.type) {
        case "start":
          await this.start(command.runId, command.request, command.userMessageId);
          return;
        case "prompt":
          await this.prompt(command.runId, command.prompt, command.userMessageId);
          return;
        case "control":
          // Network requests must not delay approvals or interrupts on the command stream.
          if (command.action === "skill_market") {
            void this.control(command.runId, command.requestId, command.action, command.payload);
            return;
          }
          await this.control(command.runId, command.requestId, command.action, command.payload);
          return;
        case "approval_decision": {
          // Unknown or replayed decisions must never be retained for a future tool.
          const run = this.runs.get(command.runId);
          if (run?.requestedApprovals.delete(command.approvalId)) run.approvals.push(command);
          return;
        }
        case "shutdown":
          for (const run of this.runs.values()) {
            clearTimeout(run.interruptCloseTimer);
            run.approvals.close();
            run.requestedApprovals.clear();
            run.input.close();
            run.query.close?.();
            run.scope.dispose();
          }
          this.runs.clear();
          await cancelAllInstalls();
          return;
      }
    } catch (error) {
      if ("runId" in command) {
        await this.emitCommandError(command.runId, error);
      }
    }
  }

  private async start(runId: string, request: ClaudeTurnRequest, userMessageId: string): Promise<void> {
    if (!isUuid(userMessageId)) {
      await this.emitInvalidUserMessageId(runId);
      return;
    }
    if (this.runs.has(runId)) {
      throw new Error(`Run ${runId} already exists`);
    }

    const input = createAsyncInput<SDKUserMessage>();
    const approvals = createApprovalBuffer();
    const requestedApprovals = new Set<string>();
    const scope = queryScope(request);
    let createdQuery: ClaudeQuery | undefined;
    try {
      input.push(userMessage(request.prompt, userMessageId, await loadChatImages(request.images ?? [], this.attachmentsRoot)));
      const queryFunction = this.query ?? await importSdkQuery();
      let activeRun: ActiveRun | undefined;
      let skillsWarning: string | undefined;
      const queryArgs = createSdkQueryArgs(
        request,
        input,
        { approvalDecisions: approvals },
        async (event) => {
          if (event.type !== "approval_request") return this.emitEvent(runId, event);
          if (activeRun) activeRun.startedWork=true;
          requestedApprovals.add(event.approvalId);
          try {
            await this.emitEvent(runId, event);
          } catch (error) {
            requestedApprovals.delete(event.approvalId);
            throw error;
          }
        },
        () => activeRun?.sessionId,
        scope.cwd,
      );
      if (!isProjectFree(request) && !(request.permissionMode === "plan" && request.sdkOptions?.strictMcpConfig === true)) {
        const codebenchMcp = createCodebenchMcp({
          runId,
          cwd: request.cwd ?? process.cwd(),
          verificationScripts: this.verificationScripts,
          emit: (envelope) => this.emit(envelope),
        });
        // Live SDK objects and callbacks never cross the JSON sidecar protocol boundary.
        queryArgs.options.mcpServers = {
          ...(queryArgs.options.mcpServers ?? {}),
          codebench: codebenchMcp.mcpServer,
        } as unknown as typeof queryArgs.options.mcpServers;
        queryArgs.options.hooks = mergeHooks(queryArgs.options.hooks, codebenchMcp.hooks);
        if (request.botHome) {
          // Fails the run when the home is outside the bots root: memory tools never touch other paths.
          const bot = await createBotMcp({ botHome: request.botHome, project:request.botProject ?? request.cwd });
          queryArgs.options.mcpServers = {
            ...(queryArgs.options.mcpServers ?? {}),
            bot_memory: bot.memoryServer,
            bot_item: bot.itemServer,
          } as unknown as typeof queryArgs.options.mcpServers;
          queryArgs.options.allowedTools = [...(queryArgs.options.allowedTools ?? []), "mcp__bot_memory", "mcp__bot_item"];
        }
        skillsWarning = (await applySkillPacks(queryArgs.options, request)).warning;
      }
      const query = createdQuery = queryFunction(queryArgs);
      const run: ActiveRun = {
        scope,
        id: runId,
        request,
        input,
        query,
        approvals,
        requestedApprovals,
        pendingTurns: 1,
        hasReceivedPartialText: false,
        emittedToolUseIds: new Set(),
        activeToolUseIds: new Set(),
        pendingToolInputs: new Map(),
      };
      activeRun = run;
      this.runs.set(runId, run);
      if (skillsWarning) {
        await this.emitEvent(runId, { type: "sdk_message", messageType: "skills_warning", payload: { message: skillsWarning } });
      }
      void this.drain(run).catch(() => undefined);
    } catch (error) {
      if (this.runs.get(runId)?.query === createdQuery) {
        this.runs.delete(runId);
      }
      approvals.close();
      requestedApprovals.clear();
      input.close();
      createdQuery?.close?.();
      scope.dispose();
      throw error;
    }
  }

  private async prompt(runId: string, prompt: string, userMessageId: string): Promise<void> {
    if (!isUuid(userMessageId)) {
      await this.emitInvalidUserMessageId(runId);
      return;
    }
    const run = this.requireRun(runId);
    run.input.push(userMessage(prompt, userMessageId));
    run.pendingTurns++;
  }

  private async control(
    runId: string,
    requestId: string,
    action: RunControlAction,
    payload: JsonValue | InspectControlPayload | undefined,
  ): Promise<void> {
    try {
      if (action === "skill_market") {
        const result = await skillMarket(payload);
        await this.emit({ type: "control_result", runId, requestId, action, result: toJsonSafe(result) });
        return;
      }
      if (action === "list_skills") {
        const skills = await scanSkills(parseListSkillsPayload(payload));
        await this.emit({ type: "control_result", runId, requestId, action, result: toJsonSafe({ skills }) });
        return;
      }
      const run = this.runs.get(runId);
      if (!run) {
        if (action === "inspect") {
          await this.inspectEphemeral(runId, requestId, parseInspectPayload(payload));
          return;
        }
        throw new Error(`Unknown active run ${runId}`);
      }
      if (run.scope.cwd && action !== "inspect" && action !== "interrupt" && action !== "set_model" && action !== "set_max_thinking_tokens") {
        throw new Error("无项目会话不支持修改权限或回滚文件。");
      }
      if (action === "interrupt") {
        run.approvals.close();
        run.requestedApprovals.clear();
        run.input.close();
        if (!run.interruptCloseTimer) {
          run.interruptCloseTimer = setTimeout(() => {
            run.query.close?.();
          }, INTERRUPT_CLOSE_GRACE_MS);
          (run.interruptCloseTimer as { unref?: () => void }).unref?.();
        }
        if (run.query.interrupt) {
          await run.query.interrupt();
        } else {
          run.query.close?.();
        }
        await this.emit({ type: "control_result", runId, requestId, action });
        return;
      }

      const query = run.query as ClaudeQuery & QueryControls;
      switch (action) {
        case "set_permission_mode": {
          const control = parsePermissionModePayload(payload);
          // bypass is granted by our approval callback, so the SDK stays in default. Every other
          // mode, dontAsk included, is the SDK's own, which keeps a live switch equal to a start.
          await query.setPermissionMode(control.mode === "bypassPermissions" ? "default" : control.mode);
          run.request.permissionMode = control.mode;
          await this.emit({ type: "control_result", runId, requestId, action });
          return;
        }
        case "set_model": {
          const control = parseModelPayload(payload);
          await query.setModel(control.model);
          await this.emit({ type: "control_result", runId, requestId, action });
          return;
        }
        case "set_max_thinking_tokens": {
          const control = parseMaxThinkingTokensPayload(payload);
          await query.setMaxThinkingTokens(control.maxThinkingTokens, control.thinkingDisplay);
          await this.emit({ type: "control_result", runId, requestId, action });
          return;
        }
        case "rewind_preview":
        case "rewind_apply": {
          if (!run.request.enableFileCheckpointing) {
            throw new Error("File checkpointing is not enabled for this run");
          }
          const control = parseRewindPayload(action, payload);
          const result = action === "rewind_preview"
            ? await query.rewindFiles(control.userMessageId, { dryRun: true })
            : await query.rewindFiles(control.userMessageId);
          await this.emit({ type: "control_result", runId, requestId, action, result: toJsonSafe(result) });
          return;
        }
        case "inspect": {
          await this.emitInspectionResult(runId, requestId, query);
          return;
        }
      }
    } catch (error) {
      await this.emitControlError(runId, requestId, action, error);
    }
  }

  private async inspectEphemeral(runId: string, requestId: string, request: ClaudeTurnRequest): Promise<void> {
    const input = createAsyncInput<SDKUserMessage>();
    let query: (ClaudeQuery & QueryControls) | undefined;
    const scope = queryScope(request);
    let inspectionError: unknown;
    let result: JsonValue | undefined;
    try {
      const queryFunction = this.query ?? await importSdkQuery();
      // A closed streaming input initializes SDK controls without starting an agent turn.
      query = queryFunction(createSdkQueryArgs(request, input, {}, undefined, undefined, scope.cwd)) as ClaudeQuery & QueryControls;
      result = await collectDiagnostics(query);
    } catch (error) {
      inspectionError = error;
      throw error;
    } finally {
      input.close();
      try {
        await query?.interrupt?.();
      } catch (cleanupError) {
        if (inspectionError === undefined) {
          throw cleanupError;
        }
      } finally {
        query?.close?.();
        scope.dispose();
      }
    }
    if (result === undefined) {
      throw new Error("SDK inspection did not return diagnostics");
    }
    await this.emit({ type: "control_result", runId, requestId, action: "inspect", result });
  }

  private async emitInspectionResult(
    runId: string,
    requestId: string,
    query: QueryControls,
  ): Promise<void> {
    await this.emit({
      type: "control_result",
      runId,
      requestId,
      action: "inspect",
      result: await collectDiagnostics(query),
    });
  }

  private async drain(run: ActiveRun): Promise<void> {
    try {
      for await (const message of this.withStallTimeout(run)) {
        try {
          checkProviderAuth(run.request, message, !run.startedWork && !run.pendingToolInputs.size);
        } catch (error) {
          // Leaving the async iterator alone can leave CLI retries running in the background.
          run.query.close?.();
          throw error;
        }
        const events = mapSdkMessage(message, run.request.id, run.sessionId, {
          emittedToolUseIds: run.emittedToolUseIds,
          pendingToolInputs: run.pendingToolInputs,
          suppressAssistantText: run.hasReceivedPartialText,
          forwardSubagentText: run.request.forwardSubagentText,
        });
        for (const event of events) {
          if (event.type!=="session_start" && !(event.type==="sdk_message" && event.messageType==="rate_limit_event")) run.startedWork=true;
          if (event.type === "result" && run.query.getContextUsage) event.contextUsage = await contextSnapshot(run.query);
          if (event.type === "session_start") {
            run.sessionId = event.sessionId;
          } else if ("sessionId" in event && event.sessionId) {
            run.sessionId = event.sessionId;
          }
          if (event.type === "tool_start") run.activeToolUseIds.add(event.toolUseId);
          if (event.type === "tool_stop") run.activeToolUseIds.delete(event.toolUseId);
          if (event.type === "text_delta" && !event.parentToolUseId) {
            run.hasReceivedPartialText = true;
          }
          await this.emitEvent(run.id, event);
        }
        if (events.some(event => event.type === "result")) {
          run.emittedToolUseIds.clear();
          run.activeToolUseIds.clear();
          run.pendingToolInputs.clear();
          run.hasReceivedPartialText = false;
          // A streaming query may wait for another input forever after the final turn.
          if (--run.pendingTurns === 0) {
            run.input.close();
            if (!run.request.promptSuggestions) return;
            // When promptSuggestions is enabled, Claude Agent SDK emits one `prompt_suggestion`
            // message shortly after `result`. Drain briefly without blocking the UI turn.
            const deadline = Date.now() + 6_000;
            const iter = run.query[Symbol.asyncIterator]();
            let streamEnded = false;
            while (Date.now() < deadline) {
              const remaining = Math.max(1, deadline - Date.now());
              let timer: ReturnType<typeof setTimeout> | undefined;
              let timedOut = false;
              const next = await Promise.race([
                iter.next().catch(() => ({ done: true as const, value: undefined })),
                new Promise<{ done: true; value: undefined }>(resolve => {
                  timer = setTimeout(() => { timedOut = true; resolve({ done: true, value: undefined }); }, remaining);
                  (timer as { unref?: () => void }).unref?.();
                }),
              ]);
              if (timer) clearTimeout(timer);
              if (next.done) {
                streamEnded = !timedOut;
                break;
              }
              const extra = mapSdkMessage(next.value, undefined, run.sessionId, {
                emittedToolUseIds: run.emittedToolUseIds,
                pendingToolInputs: run.pendingToolInputs,
                suppressAssistantText: false,
                forwardSubagentText: run.request.forwardSubagentText,
              });
              for (const ev of extra) {
                if (ev.type === "sdk_message" && ev.messageType === "prompt_suggestion") {
                  await this.emitEvent(run.id, ev);
                  run.query.close?.();
                  return;
                }
              }
            }
            if (!streamEnded) run.query.close?.();
            return;
          }
        }
      }
    } catch (error) {
      await this.emitError(run.id, {
        type: "error",
        sessionId: run.sessionId,
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      clearTimeout(run.interruptCloseTimer);
      run.approvals.close();
      run.requestedApprovals.clear();
      run.input.close();
      if (this.runs.get(run.id) === run) {
        this.runs.delete(run.id);
      }
      run.scope.dispose();
    }
  }

  /** Stops a run whose model went silent. Waiting for the user or for a running tool does not count. */
  private async *withStallTimeout(run: ActiveRun): AsyncIterable<unknown> {
    const iterator = run.query[Symbol.asyncIterator]();
    let finished = false;
    try {
      while (true) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const stalled = new Promise<never>((_, reject) => {
          const arm = () => {
            timer = setTimeout(() => {
              if (run.requestedApprovals.size || run.activeToolUseIds.size) return arm();
              finished = true;
              reject(new Error(`模型请求超时：${Math.max(1, Math.round(this.stallTimeoutMs / 60_000))} 分钟没有收到任何事件，已停止本次运行。可以重试，或检查网络和模型配置。`));
              // Leaving the iterator alone would keep the CLI running in the background.
              run.query.close?.();
            }, this.stallTimeoutMs);
          };
          arm();
        });
        try {
          const next = await Promise.race([iterator.next(), stalled]);
          if (next.done) {
            finished = true;
            return;
          }
          yield next.value;
        } finally {
          clearTimeout(timer);
        }
      }
    } finally {
      // As `for await` would: a consumer that stops early ends the query.
      if (!finished) await iterator.return?.();
    }
  }

  private requireRun(runId: string): ActiveRun {
    const run = this.runs.get(runId);
    if (!run) {
      throw new Error(`Unknown active run ${runId}`);
    }
    return run;
  }

  private async emitEvent(runId: string, event: ClaudeAgentEvent): Promise<void> {
    await this.emit({ type: "event", runId, event });
  }

  private async emitInvalidUserMessageId(runId: string): Promise<void> {
    await this.emitError(runId, {
      type: "error",
      message: "Invalid user message ID: expected a UUID",
      code: "invalid_user_message_id",
    });
  }

  private async emitCommandError(runId: string, error: unknown): Promise<void> {
    await this.emitError(runId, {
      type: "error",
      message: error instanceof Error ? error.message : String(error),
      code: "sidecar_command_error",
    });
  }

  private async emitError(runId: string, event: ClaudeAgentEvent): Promise<void> {
    try {
      await this.emitEvent(runId, event);
    } catch {
      // A broken output sink must not leave the detached stream as an unhandled rejection.
    }
  }

  private async emitControlError(
    runId: string,
    requestId: string,
    action: RunControlAction,
    error: unknown,
  ): Promise<void> {
    try {
      await this.emit({
        type: "control_error",
        runId,
        requestId,
        action,
        message: error instanceof Error ? error.message : String(error),
      });
    } catch {
      // The command loop remains alive even when its output sink is unavailable.
    }
  }
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const permissionModes = new Set<PermissionMode>([
  "default",
  "acceptEdits",
  "plan",
  "dontAsk",
  "auto",
  "bypassPermissions",
]);

function isUuid(value: string): value is UUID {
  return uuidPattern.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

function invalidPayload(action: RunControlAction): never {
  throw new Error(`Invalid ${action} payload`);
}

function parsePermissionModePayload(payload: unknown): { mode: PermissionMode } {
  if (!isRecord(payload) || !hasOnlyKeys(payload, ["mode"]) || typeof payload.mode !== "string" || !permissionModes.has(payload.mode as PermissionMode)) {
    return invalidPayload("set_permission_mode");
  }
  return { mode: payload.mode as PermissionMode };
}

function parseModelPayload(payload: unknown): { model?: string } {
  if (!isRecord(payload) || !hasOnlyKeys(payload, ["model"]) || ("model" in payload && typeof payload.model !== "string")) {
    return invalidPayload("set_model");
  }
  return "model" in payload ? { model: payload.model as string } : {};
}

function parseMaxThinkingTokensPayload(
  payload: unknown,
): { maxThinkingTokens: number | null; thinkingDisplay?: "summarized" | "omitted" | null } {
  if (!isRecord(payload) || !hasOnlyKeys(payload, ["maxThinkingTokens", "thinkingDisplay"])) {
    return invalidPayload("set_max_thinking_tokens");
  }
  const maxThinkingTokens = payload.maxThinkingTokens;
  const thinkingDisplay = payload.thinkingDisplay;
  if ((typeof maxThinkingTokens !== "number" && maxThinkingTokens !== null)
    || (typeof maxThinkingTokens === "number" && !Number.isFinite(maxThinkingTokens))
    || (thinkingDisplay !== undefined && thinkingDisplay !== null && thinkingDisplay !== "summarized" && thinkingDisplay !== "omitted")) {
    return invalidPayload("set_max_thinking_tokens");
  }
  return {
    maxThinkingTokens,
    ...(thinkingDisplay === undefined ? {} : { thinkingDisplay }),
  };
}

function parseRewindPayload(
  action: "rewind_preview" | "rewind_apply",
  payload: unknown,
): { userMessageId: UUID } {
  if (!isRecord(payload) || !hasOnlyKeys(payload, ["userMessageId"]) || typeof payload.userMessageId !== "string" || !isUuid(payload.userMessageId)) {
    return invalidPayload(action);
  }
  return { userMessageId: payload.userMessageId };
}

function parseListSkillsPayload(payload: unknown): ListSkillsPayload {
  const strings = (value: Record<string, unknown>, keys: string[]) =>
    hasOnlyKeys(value, keys) && keys.every(key => typeof value[key] === "string");
  if (!isRecord(payload) || !hasOnlyKeys(payload, ["cwd", "bots"]) ||
      (payload.cwd !== undefined && typeof payload.cwd !== "string") ||
      (payload.bots !== undefined && !(Array.isArray(payload.bots) &&
        payload.bots.every(bot => isRecord(bot) && strings(bot, ["id", "name", "home"]))))) {
    return invalidPayload("list_skills");
  }
  return payload as ListSkillsPayload;
}

function parseInspectPayload(payload: unknown): ClaudeTurnRequest {
  if (!isInspectControlPayload(payload)) {
    return invalidPayload("inspect");
  }
  return payload.request;
}

async function collectDiagnostics(query: QueryControls): Promise<JsonValue> {
  const result = await Promise.all([
    query.initializationResult(),
    query.supportedModels(),
    query.supportedCommands(),
    query.mcpServerStatus(),
    query.accountInfo(),
  ]);
  return toJsonSafe({
    initializationResult: result[0],
    supportedModels: result[1],
    supportedCommands: result[2],
    mcpServerStatus: result[3],
    accountInfo: result[4],
  });
}

function toJsonSafe(value: unknown): JsonValue {
  const serialized = JSON.stringify(value);
  if (serialized === undefined) {
    throw new Error("SDK control result is not JSON-serializable");
  }
  return JSON.parse(serialized) as JsonValue;
}

/** Both sets of hooks run: matchers are appended per event. */
function mergeHooks(first: unknown, second: Record<string, unknown[] | undefined>) {
  const merged: Record<string, unknown[]> = { ...(first as Record<string, unknown[]> | undefined) };
  for (const [event, matchers] of Object.entries(second)) merged[event] = [...(merged[event] ?? []), ...(matchers ?? [])];
  return merged;
}

export function createApprovalBuffer(): ApprovalBuffer {
  let closed = false;
  const pending = new Map<string, (decision: ClaudeApprovalDecision | undefined) => void>();
  const buffered = new Map<string, ClaudeApprovalDecision>();
  return {
    close() {
      closed = true;
      buffered.clear();
      for (const resolve of pending.values()) resolve(undefined);
      pending.clear();
    },
    push(decision) {
      if (closed) return;
      const resolve = pending.get(decision.approvalId);
      if (resolve) {
        pending.delete(decision.approvalId);
        resolve(decision);
      } else {
        buffered.set(decision.approvalId, decision);
      }
    },
    waitForDecision(approvalId) {
      if (closed || pending.has(approvalId)) return Promise.resolve(undefined);
      const decision = buffered.get(approvalId);
      if (decision) {
        buffered.delete(approvalId);
        return Promise.resolve(decision);
      }
      return new Promise((resolve) => pending.set(approvalId, resolve));
    },
  };
}
