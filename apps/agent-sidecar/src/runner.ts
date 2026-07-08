import type { ClaudeAgentEvent, ClaudeApprovalDecision, ClaudeTurnRequest, JsonValue } from "@app/protocol";

type QueryArgs = {
  prompt: string;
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
    mcpServers?: Record<string, {
      type: "stdio";
      command: string;
      args?: string[];
      env?: Record<string, string>;
    }>;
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
    canUseTool: (
      toolName: string,
      input: Record<string, unknown>,
      context?: unknown,
    ) => Promise<PermissionResult>;
  };
};

export type ClaudeQueryFunction = (args: QueryArgs) => AsyncIterable<unknown>;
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

  const queryArgs: QueryArgs = {
    prompt: request.prompt,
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
      canUseTool: async (toolName, input, context) => {
        // bypassPermissions / dontAsk: auto-approve everything
        if (request.permissionMode === "bypassPermissions" || request.permissionMode === "dontAsk") {
          return { behavior: "allow", updatedInput: input, decisionClassification: "user_temporary" };
        }

        // acceptEdits / auto: auto-approve Bash and read-only tools, still ask for others
        if (request.permissionMode === "acceptEdits" || request.permissionMode === "auto") {
          const autoApproveTools = new Set(["Bash", "bash", "Read", "Grep", "Glob", "List"]);
          if (autoApproveTools.has(toolName)) {
            return { behavior: "allow", updatedInput: input, decisionClassification: "user_temporary" };
          }
        }

        const approvalId = createApprovalId();
        const approvalDetails = approvalDetailsFromContext(context);
        const title = typeof approvalDetails.title === "string" ? approvalDetails.title : undefined;
        const message = title ?? `${toolName} 需要在桌面端批准后才能执行。`;
        await emitEvent({
          type: "approval_request",
          approvalId,
          sessionId,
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

  try {
    const iterable = withInactivityTimeout(
      withTotalTimeout(query(queryArgs), DEFAULT_TOTAL_TIMEOUT_MS),
      DEFAULT_INACTIVITY_TIMEOUT_MS,
    );
    for await (const message of iterable) {
      const mappedEvents = mapSdkMessage(message, request.id, sessionId, {
        emittedToolUseIds,
        pendingToolInputs,
        suppressAssistantText: hasReceivedPartialText,
      });
      for (const event of mappedEvents) {
        if (event.type === "session_start") {
          sessionId = event.sessionId;
        } else if ("sessionId" in event && event.sessionId) {
          sessionId = event.sessionId;
        }
        if (event.type === "text_delta") {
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
  }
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

function buildSdkEnv(request: ClaudeTurnRequest): Record<string, string | undefined> {
  return {
    ...process.env,
    ...(nonEmptyString(request.apiKey) ? { ANTHROPIC_API_KEY: request.apiKey.trim() } : {}),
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
    settingSources: request.settingSources,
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
  } = {},
): ClaudeAgentEvent[] {
  const message = asRecord(rawMessage);
  if (!message) {
    return [];
  }

  const sessionId = stringValue(message.session_id) ?? knownSessionId;

  if (message.type === "system") {
    return sessionId ? [{ type: "session_start", sessionId, requestId }] : [];
  }

  if (message.type === "stream_event") {
    return mapStreamEvent(asRecord(message.event), sessionId, options);
  }

  if (message.type === "assistant") {
    return mapAssistantMessage(asRecord(message.message), sessionId, options);
  }

  if (message.type === "user") {
    return mapUserMessage(asRecord(message.message), sessionId);
  }

  if (message.type === "result") {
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

async function importSdkQuery(): Promise<ClaudeQueryFunction> {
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
  options: { emittedToolUseIds?: Set<string>; suppressAssistantText?: boolean } = {},
): ClaudeAgentEvent[] {
  const events: ClaudeAgentEvent[] = [];
  for (const block of contentBlocks(message)) {
    if (!options.suppressAssistantText && block.type === "text" && typeof block.text === "string" && block.text.length > 0) {
      events.push({ type: "text_delta", sessionId, text: block.text });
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
