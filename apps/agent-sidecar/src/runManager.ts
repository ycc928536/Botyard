import type {
  ClaudeAgentEvent,
  ClaudeApprovalDecision,
  ClaudeTurnRequest,
  InspectControlPayload,
  JsonValue,
  PermissionMode,
  RunControlAction,
  SidecarCommand,
  SidecarEnvelope,
} from "@app/protocol";
import { isInspectControlPayload } from "@app/protocol";
import type { Query as SdkQuery } from "@anthropic-ai/claude-agent-sdk";
import type { UUID } from "crypto";

import { createAsyncInput, type AsyncInput } from "./asyncInput.js";
import { createBotMcp } from "./botMcp.js";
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
  pendingToolInputs: Map<string, { json: string; name?: string }>;
};

export class RunManager {
  private readonly runs = new Map<string, ActiveRun>();
  private readonly query?: ClaudeQueryFunction;
  private readonly emit: (envelope: SidecarEnvelope) => void | Promise<void>;
  private readonly verificationScripts: VerificationScripts;

  constructor(dependencies: RunManagerDependencies = {}) {
    this.query = dependencies.query;
    this.emit = dependencies.emit ?? (() => undefined);
    this.verificationScripts = dependencies.verificationScripts ?? {};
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
            run.approvals.close();
            run.requestedApprovals.clear();
            run.input.close();
            run.query.close?.();
            run.scope.dispose();
          }
          this.runs.clear();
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
    input.push(createUserMessage(request.prompt, userMessageId));
    const queryFunction = this.query ?? await importSdkQuery();
    const scope = queryScope(request);
    try {
      let activeRun: ActiveRun | undefined;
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
        queryArgs.options.hooks = codebenchMcp.hooks;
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
      }
      const query = queryFunction(queryArgs);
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
        pendingToolInputs: new Map(),
      };
      activeRun = run;
      this.runs.set(runId, run);
      void this.drain(run).catch(() => undefined);
    } catch (error) {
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
    run.input.push(createUserMessage(prompt, userMessageId));
    run.pendingTurns++;
  }

  private async control(
    runId: string,
    requestId: string,
    action: RunControlAction,
    payload: JsonValue | InspectControlPayload | undefined,
  ): Promise<void> {
    try {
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
        if (!run.query.interrupt) {
          return;
        }
        await run.query.interrupt();
        await this.emit({ type: "control_result", runId, requestId, action });
        return;
      }

      const query = run.query as ClaudeQuery & QueryControls;
      switch (action) {
        case "set_permission_mode": {
          const control = parsePermissionModePayload(payload);
          await query.setPermissionMode(control.mode);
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
      for await (const message of run.query) {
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
        });
        for (const event of events) {
          if (event.type!=="session_start" && !(event.type==="sdk_message" && event.messageType==="rate_limit_event")) run.startedWork=true;
          if (event.type === "result" && run.query.getContextUsage) event.contextUsage = await contextSnapshot(run.query);
          if (event.type === "session_start") {
            run.sessionId = event.sessionId;
          } else if ("sessionId" in event && event.sessionId) {
            run.sessionId = event.sessionId;
          }
          if (event.type === "text_delta") {
            run.hasReceivedPartialText = true;
          }
          await this.emitEvent(run.id, event);
        }
        if (events.some(event => event.type === "result")) {
          run.emittedToolUseIds.clear();
          run.pendingToolInputs.clear();
          run.hasReceivedPartialText = false;
          // A streaming query may wait for another input forever after the final turn.
          if (--run.pendingTurns === 0) {
            run.input.close();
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
      run.approvals.close();
      run.requestedApprovals.clear();
      run.input.close();
      if (this.runs.get(run.id) === run) {
        this.runs.delete(run.id);
      }
      run.scope.dispose();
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

function createUserMessage(prompt: string, userMessageId: UUID): SDKUserMessage {
  return {
    type: "user",
    message: { role: "user", content: prompt },
    parent_tool_use_id: null,
    uuid: userMessageId,
  };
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
