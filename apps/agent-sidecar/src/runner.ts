import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ContextCategory, ContextUsage, ClaudeAgentEvent, ClaudeApprovalDecision, ClaudeTurnRequest, ClaudeMcpServerConfig, JsonValue } from "@app/protocol";
import type { SDKUserMessage as ClaudeSdkUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { randomUUID } from "node:crypto";
import { loadChatImages, userMessage } from "./chatImages.js";
import { riskyCommand } from "./riskyCommand.js";

export type SDKUserMessage = ClaudeSdkUserMessage;

export type QueryArgs = {
  prompt: string | AsyncIterable<SDKUserMessage>;
  options: Record<string, unknown> & {
    includePartialMessages: true;
    cwd?: string;
    resume?: string;
    sessionId?: string;
    model?: string;
    fallbackModel?: string;
    maxTurns?: number;
    allowedTools?: string[];
    disallowedTools?: string[];
    permissionMode?: string;
    systemPrompt?: string;
    mcpServers?: Record<string, ClaudeMcpServerConfig>;
    additionalDirectories?: string[];
    tools?: unknown;
    toolAliases?: Record<string, string>;
    agent?: string;
    agents?: Record<string, unknown>;
    forwardSubagentText?: boolean;
    agentProgressSummaries?: boolean;
    continue?: boolean;
    forkSession?: boolean;
    resumeSessionAt?: string;
    persistSession?: boolean;
    enableFileCheckpointing?: boolean;
    sandbox?: unknown;
    thinking?: unknown;
    effort?: string | number;
    maxThinkingTokens?: number;
    maxBudgetUsd?: number;
    taskBudget?: { total: number };
    plugins?: unknown[];
    skills?: string[] | "all";
    settings?: unknown;
    managedSettings?: unknown;
    settingSources?: string[];
    promptSuggestions?: boolean;
    includeHookEvents?: boolean;
    debug?: boolean;
    debugFile?: string;
    extraArgs?: Record<string, string | null>;
    betas?: string[];
    pathToClaudeCodeExecutable?: string;
    executable?: string;
    executableArgs?: string[];
    outputFormat?: unknown;
    toolConfig?: unknown;
    permissionPromptToolName?: string;
    planModeInstructions?: string;
    allowDangerouslySkipPermissions?: boolean;
    env?: Record<string, string | undefined>;
    hooks?: unknown;
    canUseTool: (
      toolName: string,
      input: Record<string, unknown>,
      context?: unknown,
    ) => Promise<PermissionResult>;
  };
};

export type ClaudeQuery = AsyncIterable<unknown> & {
  getContextUsage?: () => Promise<ContextUsage>;
  interrupt?: () => void | Promise<void>;
  close?: () => void;
};

function sanitizeCategories(raw: unknown): ContextCategory[] {
  if (!Array.isArray(raw)) return [];
  const result: ContextCategory[] = [];
  for (const item of raw.slice(0, 24)) {
    const { name, tokens, isDeferred } = (item ?? {}) as { name?: unknown; tokens?: unknown; isDeferred?: unknown };
    if (typeof name !== "string" || !name.trim() || !Number.isSafeInteger(tokens) || (tokens as number) < 0) continue;
    result.push({ name: name.slice(0, 60), tokens: tokens as number, ...(isDeferred === true ? { deferred: true } : {}) });
  }
  return result;
}

// Never forward the raw SDK response: it can contain paths and tool metadata.
export async function contextSnapshot(query: ClaudeQuery): Promise<ContextUsage | undefined> {
  if (!query.getContextUsage) return;
  // tsconfig.base.json includes "DOM" in lib for the desktop app's sake, so the ambient
  // setTimeout here type-checks against the browser overload (returns number) even
  // though this file runs on Node and gets a Timeout object back at runtime.
  let timer: NodeJS.Timeout | undefined;
  try {
    const usage = await Promise.race([
      query.getContextUsage(),
      new Promise<undefined>(resolve => { timer = setTimeout(resolve, 650) as unknown as NodeJS.Timeout; })
    ]);
    if (!usage) return;
    const { totalTokens, maxTokens, model } = usage;
    if (Number.isSafeInteger(totalTokens) && totalTokens >= 0 && Number.isSafeInteger(maxTokens) && maxTokens > 0 && typeof model === "string") {
      const categories = sanitizeCategories((usage as { categories?: unknown }).categories);
      return { totalTokens, maxTokens, model, ...(categories.length ? { categories } : {}) };
    }
  } catch {
    // Older CLI versions may not support this optional control.
  } finally {
    clearTimeout(timer);
  }
}

export type ClaudeQueryFunction = (args: QueryArgs) => ClaudeQuery;
export type ClaudeEventEmitter = (event: ClaudeAgentEvent) => void | Promise<void>;
export type ApprovalDecisionWaiter = {
  waitForDecision: (approvalId: string) => Promise<ClaudeApprovalDecision | undefined>;
};
type PermissionResult =
  | {
    behavior: "allow";
    updatedInput?: Record<string, unknown>;
    decisionClassification: "user_temporary";
  }
  | {
    behavior: "deny";
    message: string;
    decisionClassification: "user_reject";
  };

export type RunClaudeTurnDependencies = {
  approvalDecisions?: ApprovalDecisionWaiter;
  query?: ClaudeQueryFunction;
  /** Where pasted images are read from; tests point it elsewhere. */
  attachmentsRoot?: string;
};

const DEFAULT_INACTIVITY_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes
const DEFAULT_TOTAL_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

export async function runClaudeTurn(
  request: ClaudeTurnRequest,
  emit: ClaudeEventEmitter,
  dependencies: RunClaudeTurnDependencies = {},
): Promise<void> {
  const query = dependencies.query ?? (await importSdkQuery());
  let sessionId: string | undefined;
  let hasReceivedPartialText = false;
  const pendingToolInputs = new Map<string, { json: string; name?: string }>();
  const emittedToolUseIds = new Set<string>();

  const emitEvent = async (event: ClaudeAgentEvent) => {
    await emit(event);
  };

  const scope = queryScope(request);
  try {
    const images = await loadChatImages(request.images ?? [], dependencies.attachmentsRoot);
    // Image blocks can only be sent as a streamed user message.
    const prompt = images.length
      ? (async function* () { yield userMessage(request.prompt, randomUUID(), images); })()
      : request.prompt;
    const queryArgs = createSdkQueryArgs(request, prompt, dependencies, emitEvent, () => sessionId, scope.cwd);
    const activeQuery = query(queryArgs);
    const iterable = withInactivityTimeout(
      withTotalTimeout(activeQuery, DEFAULT_TOTAL_TIMEOUT_MS),
      DEFAULT_INACTIVITY_TIMEOUT_MS,
    );
    for await (const message of iterable) {
      try {
        checkProviderAuth(request, message, !hasReceivedPartialText && !emittedToolUseIds.size && !pendingToolInputs.size);
      } catch (error) {
        activeQuery.close?.();
        throw error;
      }
      const mappedEvents = mapSdkMessage(message, request.id, sessionId, {
        emittedToolUseIds,
        pendingToolInputs,
        suppressAssistantText: hasReceivedPartialText,
        forwardSubagentText: request.forwardSubagentText,
      });
      for (const event of mappedEvents) {
        if (event.type === "result" && activeQuery.getContextUsage) event.contextUsage = await contextSnapshot(activeQuery);
        if (event.type === "session_start") {
          sessionId = event.sessionId;
        } else if ("sessionId" in event && event.sessionId) {
          sessionId = event.sessionId;
        }
        if (event.type === "text_delta" && !event.parentToolUseId) {
          hasReceivedPartialText = true;
        }
        await emitEvent(event);
      }
    }
  } catch (error) {
    await emitEvent({
      type: "error",
      sessionId,
      message: error instanceof Error ? error.message : String(error),
    });
  } finally {
    scope.dispose();
  }
}

export function isProjectFree(request: ClaudeTurnRequest): boolean {
  return !request.cwd && Array.isArray(request.tools) && request.tools.length === 0;
}

export function queryScope(request: ClaudeTurnRequest) {
  const cwd = isProjectFree(request) ? mkdtempSync(join(tmpdir(), "codebench-chat-")) : undefined;
  let disposed = false;
  return {
    cwd,
    dispose() {
      if (!cwd || disposed) return;
      rmSync(cwd, { recursive: true, force: true });
      disposed = true;
    }
  };
}

export function createSdkQueryArgs(
  request: ClaudeTurnRequest,
  prompt: QueryArgs["prompt"],
  dependencies: Pick<RunClaudeTurnDependencies, "approvalDecisions"> = {},
  emit: ClaudeEventEmitter = () => undefined,
  getSessionId: () => string | undefined = () => undefined,
  isolatedCwd?: string,
): QueryArgs {
    if (isBigModel(request) && !nonEmptyString(request.apiKey)) {
      throw new Error("未填写智谱 API Key。请打开模型切换，点击「填写密钥」并保存。");
    }
  if (isProjectFree(request)) {
    if (!isolatedCwd) throw new Error("无项目会话需要独立的临时目录。");
    // Only carry model options and the preassembled Bot instructions/memory.
    // Never merge sdkOptions, session state, plugins or filesystem settings here.
    return {
      prompt,
      options: {
        includePartialMessages: true,
        cwd: isolatedCwd,
        env: { ...buildSdkEnv(request), PWD: isolatedCwd, OLDPWD: undefined },
        model: request.model,
        fallbackModel: request.fallbackModel,
        maxTurns: request.maxTurns,
        systemPrompt: request.systemPrompt,
        thinking: request.thinking,
        effort: request.effort,
        maxBudgetUsd: request.maxBudgetUsd,
        maxThinkingTokens: request.maxThinkingTokens,
        tools: [],
        allowedTools: [],
        mcpServers: {},
        strictMcpConfig: true,
        settingSources: [],
        skills: [],
        persistSession: false,
        permissionMode: "default",
        canUseTool: async () => ({
          behavior: "deny", message: "无项目会话不允许使用工具。", decisionClassification: "user_reject"
        }),
      }
    };
  }
  return {
    prompt,
    options: {
      includePartialMessages: true,
      cwd: request.cwd,
      resume: request.sessionId,
      model: request.model,
      fallbackModel: request.fallbackModel,
      maxTurns: request.maxTurns,
      allowedTools: request.allowedTools,
      disallowedTools: request.disallowedTools,
      permissionMode: request.permissionMode,
      systemPrompt: request.systemPrompt,
      mcpServers: request.mcpServers,
      ...advancedSdkOptions(request),
      env: buildSdkEnv(request),
      // acceptEdits runs some file commands without consulting canUseTool, so the hook has to ask.
      hooks: {
        PreToolUse: [{
          matcher: "Bash",
          hooks: [async (input: unknown) => {
            const reason = riskReason(request, "Bash", asRecord(asRecord(input)?.tool_input));
            return reason
              ? { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: reason } }
              : { continue: true };
          }],
        }],
      },
      canUseTool: async (toolName, input, context) => {
        if (request.permissionMode === "bypassPermissions") {
          return { behavior: "allow", updatedInput: input, decisionClassification: "user_temporary" };
        }
        // The SDK denies these itself; this covers a call that reaches us during a live switch.
        if (request.permissionMode === "dontAsk") {
          return { behavior: "deny", message: `「不询问」模式拒绝了 ${toolName}：它没有被预先允许。`, decisionClassification: "user_reject" };
        }

        // acceptEdits / auto: auto-approve ordinary Bash and read-only tools, still ask for others
        const risk = riskReason(request, toolName, input);
        if (request.permissionMode === "acceptEdits" || request.permissionMode === "auto") {
          const autoApproveTools = new Set([
            "Bash", "bash", "Read", "Grep", "Glob", "List",
            // Built-in codebench MCP tools that only read Git state or touch local task state.
            "mcp__codebench__codebench_git_status",
            "mcp__codebench__codebench_git_diff",
            "mcp__codebench__codebench_task_create",
            "mcp__codebench__codebench_task_update",
            "mcp__codebench__codebench_task_complete",
          ]);
          if (!risk && autoApproveTools.has(toolName)) {
            return { behavior: "allow", updatedInput: input, decisionClassification: "user_temporary" };
          }
        }

        const approvalId = createApprovalId();
        const approvalDetails = approvalDetailsFromContext(context);
        if (risk) approvalDetails.decisionReason = risk;
        const title = typeof approvalDetails.title === "string" ? approvalDetails.title : undefined;
        const message = title ?? `${toolName} 需要在桌面端批准后才能执行。`;
        await emit({
          type: "approval_request",
          approvalId,
          sessionId: getSessionId(),
          toolName,
          input: toJsonValue(input),
          message,
          ...(Object.keys(approvalDetails).length > 0 ? { details: approvalDetails } : {}),
        });
        const decision = await dependencies.approvalDecisions?.waitForDecision(approvalId);
        if (decision?.behavior === "allow") {
          return { behavior: "allow", updatedInput: input, decisionClassification: "user_temporary" };
        }
        return {
          behavior: "deny",
          message: decision?.behavior === "deny" ? `${toolName} 已被用户拒绝。` : message,
          decisionClassification: "user_reject",
        };
      },
    },
  };
}

/** Why this call must be checked with the user although the mode would just run it. */
function riskReason(request: ClaudeTurnRequest, toolName: string, input: Record<string, unknown> | undefined) {
  if (request.permissionMode !== "acceptEdits" && request.permissionMode !== "auto") return;
  return toolName.toLowerCase() === "bash" && typeof input?.command === "string" ? riskyCommand(input.command) : undefined;
}

async function* withTotalTimeout<T>(source: AsyncIterable<T>, timeoutMs: number): AsyncIterable<T> {
  const startedAt = Date.now();
  const iterator = source[Symbol.asyncIterator]();
  while (true) {
    const remaining = timeoutMs - (Date.now() - startedAt);
    if (remaining <= 0) {
      throw new Error(`Agent turn exceeded total timeout of ${timeoutMs / 1000}s`);
    }
    const result = await Promise.race([
      iterator.next(),
      new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error(`Agent turn exceeded total timeout of ${timeoutMs / 1000}s`)), remaining);
      }),
    ]);
    if (result.done) return;
    yield result.value;
  }
}

async function* withInactivityTimeout<T>(source: AsyncIterable<T>, timeoutMs: number): AsyncIterable<T> {
  const iterator = source[Symbol.asyncIterator]();
  while (true) {
    const result = await Promise.race([
      iterator.next(),
      new Promise<never>((_, reject) => {
        setTimeout(
          () => reject(new Error(`Agent turn has been idle for ${timeoutMs / 1000}s; terminating to prevent hang`)),
          timeoutMs,
        );
      }),
    ]);
    if (result.done) return;
    yield result.value;
  }
}

export function checkProviderAuth(request: ClaudeTurnRequest, message: unknown, beforeWork=false) {
  const record = asRecord(message);
  // Use typed SDK failures only. Ordinary assistant text may quote an API error.
  if (request.fastFail && beforeWork && record &&
      ((record.type==="system" && record.subtype==="api_retry") || record.type==="assistant")) {
    const status=numberValue(record.error_status);
    const code=stringValue(record.error);
    if (code==="billing_error") throw Error("billing_error · 余额不足或无可用额度");
    if (code==="model_not_found") throw Error("model_not_found · 模型 ID 不可用");
    if (code==="authentication_failed" && !isBigModel(request)) throw Error("authentication_failed · 模型认证失败");
    if (code==="oauth_org_not_allowed") throw Error("authentication_failed · 模型认证或访问授权失败");
    if (status && [401,402,403,408,429,500,502,503,504,529].includes(status)) throw Error("HTTP "+status+" · 模型服务拒绝请求");
    if (code==="rate_limit") throw Error("rate_limit · 服务限流或额度不足");
    if (code==="server_error" || code==="overloaded") throw Error(code+" · 服务暂不可用");
    if (record.type==="system" && record.subtype==="api_retry") throw Error("server_error · 模型服务连接失败");
    if (record.type==="assistant" && code && code!=="max_output_tokens") {
      const detail = contentBlocks(asRecord(record.message))
        .map(block => block.type==="text" && typeof block.text==="string" ? block.text : "")
        .join(" ");
      if (/\[1113\]|余额不足|无可用资源包|insufficient[_ ]quota|billing_error|credit balance|payment required/i.test(detail)) {
        throw Error("billing_error · 余额不足或无可用额度");
      }
      if (/模型配置不存在|model_not_found|unknown model|model .{0,100}not found|模型不存在/i.test(detail)) {
        throw Error("model_not_found · 模型 ID 不可用");
      }
      if (/认证失败|authentication_failed|invalid[_ ](?:api[_ ]?)?key|not logged in|unauthorized/i.test(detail) && !isBigModel(request)) {
        throw Error("authentication_failed · 模型认证失败");
      }
    }
  }
  if (!isBigModel(request)) return;
  if (record?.error === "authentication_failed" ||
      (record?.type === "result" && record.is_error && String(record.result).includes("Not logged in"))) {
    throw new Error("智谱认证失败。请在右下角模型面板编辑 GLM，核对 API Key 与服务地址。无需登录 Claude。");
  }
}

function isBigModel(request: ClaudeTurnRequest) {
  return /^https:\/\/open\.bigmodel\.cn(?:\/|$)/i.test(request.baseUrl?.trim() ?? "");
}

function buildSdkEnv(request: ClaudeTurnRequest): Record<string, string | undefined> {
  const inheritedEnv = { ...process.env };
  if (nonEmptyString(request.baseUrl) || nonEmptyString(request.apiKey)) {
    // Never combine a profile key with an inherited proxy URL or Claude token.
    delete inheritedEnv.ANTHROPIC_BASE_URL;
    delete inheritedEnv.ANTHROPIC_AUTH_TOKEN;
    delete inheritedEnv.ANTHROPIC_API_KEY;
  }
  return {
    ...inheritedEnv,
    ...(nonEmptyString(request.apiKey) ? { [isBigModel(request) ? "ANTHROPIC_AUTH_TOKEN" : "ANTHROPIC_API_KEY"]: request.apiKey.trim() } : {}),
    ...(nonEmptyString(request.baseUrl) ? { ANTHROPIC_BASE_URL: request.baseUrl.trim() } : {}),
    CLAUDE_AGENT_SDK_CLIENT_APP: "codebench/0.1.0",
  };
}

function advancedSdkOptions(request: ClaudeTurnRequest): Record<string, unknown> {
  return stripUndefined({
    ...request.sdkOptions,
    additionalDirectories: request.additionalDirectories,
    tools: request.tools,
    toolAliases: request.toolAliases,
    agent: request.agent,
    agents: request.agents,
    forwardSubagentText: request.forwardSubagentText,
    agentProgressSummaries: request.agentProgressSummaries,
    continue: request.continue,
    forkSession: request.forkSession,
    resumeSessionAt: request.resumeSessionAt,
    persistSession: request.persistSession,
    enableFileCheckpointing: request.enableFileCheckpointing,
    sandbox: request.sandbox,
    thinking: request.thinking,
    effort: request.effort,
    maxThinkingTokens: request.maxThinkingTokens,
    maxBudgetUsd: request.maxBudgetUsd,
    taskBudget: request.taskBudget,
    plugins: request.plugins,
    skills: request.skills,
    settings: request.settings,
    managedSettings: request.managedSettings,
    // User settings can overwrite the selected endpoint and credentials.
    settingSources: nonEmptyString(request.baseUrl) || nonEmptyString(request.apiKey)
      ? (request.settingSources ?? ["project", "local"]).filter(source => source !== "user")
      : request.settingSources,
    promptSuggestions: request.promptSuggestions,
    includeHookEvents: request.includeHookEvents,
    debug: request.debug,
    debugFile: request.debugFile,
    extraArgs: request.extraArgs,
    betas: request.betas,
    pathToClaudeCodeExecutable: request.pathToClaudeCodeExecutable,
    executable: request.executable,
    executableArgs: request.executableArgs,
    outputFormat: request.outputFormat,
    toolConfig: request.toolConfig,
    permissionPromptToolName: request.permissionPromptToolName,
    planModeInstructions: request.planModeInstructions,
    allowDangerouslySkipPermissions: request.allowDangerouslySkipPermissions,
  });
}

function stripUndefined(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined));
}

function approvalDetailsFromContext(context: unknown): Record<string, JsonValue> {
  const record = asRecord(context);
  if (!record) return {};

  return stripUndefined({
    blockedPath: valueIfPresent(record.blockedPath),
    decisionReason: valueIfPresent(record.decisionReason),
    title: valueIfPresent(record.title),
    displayName: valueIfPresent(record.displayName),
    description: valueIfPresent(record.description),
    toolUseID: valueIfPresent(record.toolUseID),
    agentID: valueIfPresent(record.agentID),
    requestId: valueIfPresent(record.requestId),
    suggestions: valueIfPresent(record.suggestions),
  }) as Record<string, JsonValue>;
}

export function mapSdkMessage(
  rawMessage: unknown,
  requestId?: string,
  knownSessionId?: string,
  options: {
    emittedToolUseIds?: Set<string>;
    pendingToolInputs?: Map<string, { json: string; name?: string }>;
    suppressAssistantText?: boolean;
    forwardSubagentText?: boolean;
  } = {},
): ClaudeAgentEvent[] {
  const message = asRecord(rawMessage);
  if (!message) {
    return [];
  }

  const sessionId = stringValue(message.session_id) ?? knownSessionId;

  if (message.type === "system") {
    if (message.subtype === "compact_boundary") {
      const metadata = asRecord(message.compact_metadata);
      return [{type:"sdk_message",sessionId,messageType:"compaction",payload:toJsonValue({
        trigger:stringValue(metadata?.trigger) ?? "auto",preTokens:numberValue(metadata?.pre_tokens) ?? 0
      })}];
    }
    if (["task_started","task_progress","task_notification"].includes(String(message.subtype)) && stringValue(message.task_id)) {
      return [{type:"sdk_message",sessionId,messageType:"background_task",payload:{
        id:String(message.task_id), toolId:stringValue(message.tool_use_id) ?? "",
        description:stringValue(message.description) ?? "",summary:stringValue(message.summary) ?? "",
        lastTool:stringValue(message.last_tool_name) ?? "",
        status:message.subtype==="task_notification" ? stringValue(message.status) ?? "stopped" : "running"
      }}];
    }
    return sessionId ? [{ type: "session_start", sessionId, requestId }] : [];
  }

  if (message.type === "stream_event") {
    const events = mapStreamEvent(asRecord(message.event), sessionId, options);
    // Sub-agent text arrives whole in its assistant message; its fragments would read as the main reply.
    return stringValue(message.parent_tool_use_id) ? events.filter(event => event.type !== "text_delta") : events;
  }

  if (message.type === "assistant") {
    return mapAssistantMessage(asRecord(message.message), sessionId, { ...options, parentToolUseId: stringValue(message.parent_tool_use_id) });
  }

  if (message.type === "user") {
    return mapUserMessage(asRecord(message.message), sessionId);
  }

  if (message.type === "result") {
    if (message.is_error === true && message.subtype === "success") {
      const reason = stringValue(message.result) || stringArray(message.errors)?.join("\n") || "SDK 请求失败";
      return [{ type: "result", subtype: "error_api", sessionId, result: reason, errors: [reason] }];
    }
    const resultEvent: ClaudeAgentEvent = {
      type: "result",
      sessionId,
      subtype: stringValue(message.subtype) ?? "unknown",
      result: stringValue(message.result),
      errors: stringArray(message.errors),
      durationMs: numberValue(message.duration_ms),
      totalCostUsd: numberValue(message.total_cost_usd),
      usage: valueIfPresent(message.usage),
    };

    const events: ClaudeAgentEvent[] = [resultEvent];
    const errors = stringArray(message.errors);
    if (typeof message.subtype === "string" && message.subtype.startsWith("error")) {
      events.push({
        type: "error",
        sessionId,
        message: errors?.join("\n") || message.subtype,
        code: message.subtype,
      });
    }
    return events;
  }

  return [{
    type: "sdk_message",
    sessionId,
    messageType: stringValue(message.type),
    payload: toJsonValue(message),
  }];
}

export async function importSdkQuery(): Promise<ClaudeQueryFunction> {
  const sdk = (await import("@anthropic-ai/claude-agent-sdk")) as { query: ClaudeQueryFunction };
  return sdk.query;
}

let approvalSequence = 0;

function createApprovalId(): string {
  approvalSequence += 1;
  return `approval-${Date.now()}-${approvalSequence}`;
}

function mapStreamEvent(
  event: Record<string, unknown> | undefined,
  sessionId?: string,
  options: {
    emittedToolUseIds?: Set<string>;
    pendingToolInputs?: Map<string, { json: string; name?: string }>;
  } = {},
): ClaudeAgentEvent[] {
  if (!event || event.type !== "content_block_delta") {
    return [];
  }

  const delta = asRecord(event.delta);
  if (!delta) {
    return [];
  }

  if (delta.type === "text_delta" && typeof delta.text === "string") {
    return [{ type: "text_delta", sessionId, text: delta.text }];
  }

  if (delta.type === "input_json_delta" && typeof delta.partial_json === "string") {
    const contentBlock = asRecord(event.content_block);
    const toolUseId =
      stringValue(contentBlock?.id) ??
      stringValue(event.content_block_id) ??
      (typeof event.index === "number" ? String(event.index) : undefined);
    if (!toolUseId) {
      return [];
    }
    const pendingToolInputs = options.pendingToolInputs;
    if (!pendingToolInputs) return [];

    const previous = pendingToolInputs.get(toolUseId);
    const pending = {
      json: `${previous?.json ?? ""}${delta.partial_json}`,
      name: stringValue(contentBlock?.name) ?? previous?.name,
    };
    pendingToolInputs.set(toolUseId, pending);

    const input = parseJsonValue(pending.json);
    if (input === undefined || !pending.name) return [];

    pendingToolInputs.delete(toolUseId);
    options.emittedToolUseIds?.add(toolUseId);
    return [{
      type: "tool_start",
      sessionId,
      toolUseId,
      name: pending.name,
      input,
    }];
  }

  return [];
}

function parseJsonValue(value: string): JsonValue | undefined {
  try {
    return toJsonValue(JSON.parse(value));
  } catch {
    return undefined;
  }
}

function mapAssistantMessage(
  message: Record<string, unknown> | undefined,
  sessionId?: string,
  options: { emittedToolUseIds?: Set<string>; suppressAssistantText?: boolean; forwardSubagentText?: boolean; parentToolUseId?: string } = {},
): ClaudeAgentEvent[] {
  const events: ClaudeAgentEvent[] = [];
  const parentToolUseId = options.parentToolUseId;
  for (const block of contentBlocks(message)) {
    // Partial streaming only covers the main agent, so it must not suppress sub-agent text.
    const wanted = parentToolUseId ? options.forwardSubagentText : !options.suppressAssistantText;
    if (wanted && block.type === "text" && typeof block.text === "string" && block.text.length > 0) {
      events.push({ type: "text_delta", sessionId, text: block.text, ...(parentToolUseId ? { parentToolUseId } : {}) });
    }

    if (block.type === "tool_use") {
      const toolUseId = stringValue(block.id);
      const name = stringValue(block.name);
      if (toolUseId && name) {
        if (options.emittedToolUseIds?.has(toolUseId)) {
          continue;
        }
        options.emittedToolUseIds?.add(toolUseId);
        events.push({
          type: "tool_start",
          sessionId,
          toolUseId,
          name,
          input: valueIfPresent(block.input),
        });
      }
    }
  }
  return events;
}

function mapUserMessage(message: Record<string, unknown> | undefined, sessionId?: string): ClaudeAgentEvent[] {
  const events: ClaudeAgentEvent[] = [];
  for (const block of contentBlocks(message)) {
    if (block.type !== "tool_result") {
      continue;
    }

    const toolUseId = stringValue(block.tool_use_id);
    if (!toolUseId) {
      continue;
    }

    events.push({
      type: "tool_stop",
      sessionId,
      toolUseId,
      content: valueIfPresent(block.content),
      isError: booleanValue(block.is_error),
    });
  }
  return events;
}

function contentBlocks(message: Record<string, unknown> | undefined): Record<string, unknown>[] {
  const content = message?.content;
  if (Array.isArray(content)) {
    return content.flatMap((block) => {
      const record = asRecord(block);
      return record ? [record] : [];
    });
  }
  if (typeof content === "string") {
    return [{ type: "text", text: content }];
  }
  return [];
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

function booleanValue(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function stringArray(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : undefined;
}

function valueIfPresent(value: unknown): JsonValue | undefined {
  return value === undefined ? undefined : toJsonValue(value);
}

function toJsonValue(value: unknown): JsonValue {
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => toJsonValue(item));
  }

  const record = asRecord(value);
  if (!record) {
    return String(value);
  }

  return Object.fromEntries(Object.entries(record).map(([key, item]) => [key, toJsonValue(item)]));
}
