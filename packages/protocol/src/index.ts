export { riskyCommand } from "./riskyCommand.js";
export * from "./botItems.js";
export * from "./botMemory.js";
export * from "./memorySearch.js";
export * from "./skills.js";
export * from "./bundledSkills.js";
import { BUNDLED_SKILL_IDS, isBundledSkillId } from "./bundledSkills.js";
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

// Raw JSON is untrusted on both sides of the desktop/sidecar boundary.
// Only pass options that cannot select credentials, sessions, tools or executables.
const rawSdkKeys = new Set([
  "thinking", "sandbox", "effort", "maxThinkingTokens", "maxBudgetUsd", "taskBudget",
  "betas", "strictMcpConfig", "forwardSubagentText", "agentProgressSummaries",
  "debug", "includeHookEvents", "promptSuggestions", "outputFormat"
]);

export function filterRawSdkOptions(raw: Record<string, JsonValue> = {}) {
  return Object.fromEntries(Object.entries(raw).filter(([key]) => rawSdkKeys.has(key)));
}

/** Canonical set of permission modes shared across the desktop UI and the sidecar. */
export type PermissionMode =
  | "default"
  | "acceptEdits"
  | "plan"
  | "dontAsk"
  | "auto"
  | "bypassPermissions";

/** A pasted image for this turn; optional ones (from earlier messages) are skipped when unusable. */
export type ChatImage = { path: string; optional?: boolean };
/** Starts every message about an image that could not be read, so it is not mistaken for a model failure. */
export const IMAGE_READ_ERROR = "图片读取失败：";

export type ClaudeTurnRequest = {
  images?: ChatImage[];
  id?: string;
  prompt: string;
  cwd?: string;
  /** Absolute path of the active Bot's home directory; enables the bot_memory and bot_item tools. */
  botHome?: string;
  /** Original project scope when cwd is an isolated task worktree. */
  botProject?: string;
  sessionId?: string;
  model?: string;
  fallbackModel?: string;
  /** Surface initial provider failures before SDK backoff for probes and explicit failover. */
  fastFail?: boolean;
  baseUrl?: string;
  apiKey?: string;
  maxTurns?: number;
  publicWebTools?: string[];
  allowedTools?: string[];
  disallowedTools?: string[];
  permissionMode?: PermissionMode;
  systemPrompt?: string;
  mcpServers?: Record<string, ClaudeMcpServerConfig>;
  additionalDirectories?: string[];
  /** "isolated" asks a CLI-backed runtime to work in its own worktree. */
  workspaceMode?: "shared" | "isolated";
  tools?: JsonValue;
  toolAliases?: Record<string, string>;
  agent?: string;
  agents?: Record<string, JsonValue>;
  forwardSubagentText?: boolean;
  agentProgressSummaries?: boolean;
  continue?: boolean;
  forkSession?: boolean;
  resumeSessionAt?: string;
  persistSession?: boolean;
  enableFileCheckpointing?: boolean;
  sandbox?: JsonValue;
  thinking?: JsonValue;
  effort?: string | number;
  maxThinkingTokens?: number;
  maxBudgetUsd?: number;
  taskBudget?: { total: number };
  plugins?: JsonValue[];
  skills?: string[] | "all";
  /** Ids of skills shipped with the app; never paths. */
  bundledSkills?: string[];
  settings?: JsonValue | string;
  managedSettings?: JsonValue;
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
  outputFormat?: JsonValue;
  toolConfig?: JsonValue;
  permissionPromptToolName?: string;
  planModeInstructions?: string;
  allowDangerouslySkipPermissions?: boolean;
  sdkOptions?: Record<string, JsonValue>;
};

export type ClaudeMcpServerConfig = {
  type: "stdio";
  command: string;
  args?: string[];
  env?: Record<string, string>;
};

export type ClaudeSessionStartEvent = {
  type: "session_start";
  sessionId: string;
  requestId?: string;
};

export type ClaudeTextDeltaEvent = {
  type: "text_delta";
  /** Set when the text comes from a sub-agent: the tool call that spawned it. */
  parentToolUseId?: string;
  sessionId?: string;
  text: string;
};

export type ClaudeToolStartEvent = {
  type: "tool_start";
  sessionId?: string;
  toolUseId: string;
  name: string;
  input?: JsonValue;
};

export type ClaudeToolDeltaEvent = {
  type: "tool_delta";
  sessionId?: string;
  toolUseId: string;
  delta: JsonValue;
};

export type ClaudeToolStopEvent = {
  type: "tool_stop";
  sessionId?: string;
  toolUseId: string;
  content?: JsonValue;
  isError?: boolean;
};

export type ContextCategory = { name: string; tokens: number; deferred?: boolean };
export type ContextUsage = { totalTokens: number; maxTokens: number; model: string; categories?: ContextCategory[] };

export type ClaudeResultEvent = {
  contextUsage?: ContextUsage;
  type: "result";
  sessionId?: string;
  subtype: string;
  result?: string;
  errors?: string[];
  durationMs?: number;
  totalCostUsd?: number;
  usage?: JsonValue;
  /** Claude Agent SDK's `modelUsage`: cumulative token totals per model for this `query()` call, continuing a resumed session's prior total rather than starting at zero. */
  modelUsage?: JsonValue;
};

export type ClaudeErrorEvent = {
  type: "error";
  sessionId?: string;
  message: string;
  code?: string;
  details?: JsonValue;
};

export type ClaudeApprovalRequestEvent = {
  type: "approval_request";
  approvalId: string;
  sessionId?: string;
  toolName: string;
  input: JsonValue;
  message?: string;
  details?: JsonValue;
};

export type ClaudeSdkMessageEvent = {
  type: "sdk_message";
  sessionId?: string;
  messageType?: string;
  payload: JsonValue;
};

export type ClaudeApprovalDecision = {
  type: "approval_decision";
  approvalId: string;
  behavior: "allow" | "deny";
};

export type ClaudeAgentEvent =
  | ClaudeSessionStartEvent
  | ClaudeTextDeltaEvent
  | ClaudeToolStartEvent
  | ClaudeToolDeltaEvent
  | ClaudeToolStopEvent
  | ClaudeResultEvent
  | ClaudeErrorEvent
  | ClaudeApprovalRequestEvent
  | ClaudeSdkMessageEvent;

export type RunControlAction =
  | "interrupt"
  | "set_permission_mode"
  | "set_model"
  | "set_max_thinking_tokens"
  | "rewind_preview"
  | "rewind_apply"
  | "inspect"
  | "list_skills"
  | "skill_market";

/** JSON-safe summary returned by a checkpoint rewind preview. */
export type CheckpointPreview = {
  canRewind: boolean;
  filesChanged: string[];
  reason?: string;
  details?: JsonValue;
};

/** JSON-safe diagnostics gathered from a sidecar Query. */
export type SidecarDiagnostics = {
  initializationResult?: JsonValue;
  supportedModels?: JsonValue;
  supportedCommands?: JsonValue;
  mcpServerStatus?: JsonValue;
  accountInfo?: JsonValue;
};

/** Request configuration required to inspect when no run is currently active. */
export type InspectControlPayload = {
  request: ClaudeTurnRequest;
};

export type SidecarCommand =
  | { type: "start"; runId: string; request: ClaudeTurnRequest; userMessageId: string }
  | { type: "prompt"; runId: string; prompt: string; userMessageId: string }
  | {
    type: "control";
    runId: string;
    requestId: string;
    action: RunControlAction;
    payload?: JsonValue | InspectControlPayload;
  }
  | ({ type: "approval_decision"; runId: string } & ClaudeApprovalDecision)
  | { type: "shutdown" };

export type SidecarEnvelope =
  | { type: "event"; runId: string; event: ClaudeAgentEvent }
  | { type: "control_result"; runId: string; requestId: string; action: RunControlAction; result?: JsonValue }
  | { type: "control_error"; runId: string; requestId: string; action: RunControlAction; message: string };

const runControlActions = new Set<RunControlAction>([
  "interrupt",
  "set_permission_mode",
  "set_model",
  "set_max_thinking_tokens",
  "rewind_preview",
  "rewind_apply",
  "inspect",
  "list_skills",
  "skill_market",
]);

const permissionModes = new Set<PermissionMode>([
  "default",
  "acceptEdits",
  "plan",
  "dontAsk",
  "auto",
  "bypassPermissions",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isJsonValue(value: unknown, ancestors = new Set<object>()): value is JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) {
    if (ancestors.has(value)) return false;
    ancestors.add(value);
    const isJson = value.every((item) => isJsonValue(item, ancestors));
    ancestors.delete(value);
    return isJson;
  }
  if (!isRecord(value) || ancestors.has(value)) return false;

  ancestors.add(value);
  const isJson = Object.values(value).every((item) => isJsonValue(item, ancestors));
  ancestors.delete(value);
  return isJson;
}

function hasString(value: Record<string, unknown>, field: string): boolean {
  return typeof value[field] === "string";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((item) => typeof item === "string");
}

function isJsonRecord(value: unknown): value is Record<string, JsonValue> {
  return isRecord(value) && isJsonValue(value);
}

function isMcpServerConfig(value: unknown): value is ClaudeMcpServerConfig {
  return isRecord(value)
    && value.type === "stdio"
    && typeof value.command === "string"
    && (!("args" in value) || isStringArray(value.args))
    && (!("env" in value) || isStringRecord(value.env));
}

function isMcpServerConfigRecord(value: unknown): value is Record<string, ClaudeMcpServerConfig> {
  return isRecord(value) && Object.values(value).every(isMcpServerConfig);
}

function hasOptionalFields(
  value: Record<string, unknown>,
  validators: Record<string, (field: unknown) => boolean>,
): boolean {
  return Object.entries(validators).every(([field, validate]) => !(field in value) || validate(value[field]));
}

export function isClaudeTurnRequest(value: unknown): value is ClaudeTurnRequest {
  // Single whole-tree JSON/cycle check up front: every nested field is already a valid JsonValue.
  if (!isRecord(value) || typeof value.prompt !== "string" || !isJsonValue(value)) return false;
  const anyJson = () => true;

  return hasOptionalFields(value, {
    id: hasStringValue,
    cwd: hasStringValue,
    images: (field) => Array.isArray(field) && field.every(item => isRecord(item) && typeof item.path === "string" &&
      (item.optional === undefined || typeof item.optional === "boolean")),
    botHome: hasStringValue,
    botProject: hasStringValue,
    sessionId: hasStringValue,
    model: hasStringValue,
    fallbackModel: hasStringValue,
    fastFail: isBoolean,
    baseUrl: hasStringValue,
    apiKey: hasStringValue,
    maxTurns: isFiniteNumber,
    publicWebTools: isStringArray,
    allowedTools: isStringArray,
    disallowedTools: isStringArray,
    permissionMode: (field) => typeof field === "string" && permissionModes.has(field as PermissionMode),
    systemPrompt: hasStringValue,
    mcpServers: isMcpServerConfigRecord,
    additionalDirectories: isStringArray,
    workspaceMode: (field) => field === "shared" || field === "isolated",
    tools: anyJson,
    toolAliases: isStringRecord,
    agent: hasStringValue,
    agents: isRecord,
    forwardSubagentText: isBoolean,
    agentProgressSummaries: isBoolean,
    continue: isBoolean,
    forkSession: isBoolean,
    resumeSessionAt: hasStringValue,
    persistSession: isBoolean,
    enableFileCheckpointing: isBoolean,
    sandbox: anyJson,
    thinking: anyJson,
    effort: (field) => typeof field === "string" || isFiniteNumber(field),
    maxThinkingTokens: isFiniteNumber,
    maxBudgetUsd: isFiniteNumber,
    taskBudget: (field) => isRecord(field) && isFiniteNumber(field.total),
    plugins: (field) => Array.isArray(field),
    skills: (field) => field === "all" || isStringArray(field),
    bundledSkills: (field) => Array.isArray(field) && field.length <= BUNDLED_SKILL_IDS.length && field.every(isBundledSkillId),
    settings: anyJson,
    managedSettings: anyJson,
    settingSources: isStringArray,
    promptSuggestions: isBoolean,
    includeHookEvents: isBoolean,
    debug: isBoolean,
    debugFile: hasStringValue,
    extraArgs: (field) => isRecord(field) && Object.values(field).every((item) => item === null || typeof item === "string"),
    betas: isStringArray,
    pathToClaudeCodeExecutable: hasStringValue,
    executable: hasStringValue,
    executableArgs: isStringArray,
    outputFormat: anyJson,
    toolConfig: anyJson,
    permissionPromptToolName: hasStringValue,
    planModeInstructions: hasStringValue,
    allowDangerouslySkipPermissions: isBoolean,
    sdkOptions: isRecord,
  });
}

export function isInspectControlPayload(value: unknown): value is InspectControlPayload {
  return isRecord(value)
    && Object.keys(value).every((key) => key === "request")
    && "request" in value
    && isClaudeTurnRequest(value.request);
}

function hasStringValue(value: unknown): value is string {
  return typeof value === "string";
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

export function isSidecarCommand(value: unknown): value is SidecarCommand {
  if (!isRecord(value) || typeof value.type !== "string") return false;

  switch (value.type) {
    case "start":
      return hasString(value, "runId")
        && hasString(value, "userMessageId")
        && isClaudeTurnRequest(value.request);
    case "prompt":
      return hasString(value, "runId")
        && hasString(value, "prompt")
        && hasString(value, "userMessageId");
    case "control":
      return hasString(value, "runId")
        && hasString(value, "requestId")
        && typeof value.action === "string"
        && runControlActions.has(value.action as RunControlAction)
        && (!("payload" in value)
          || (value.action === "inspect"
            ? isInspectControlPayload(value.payload)
            : isJsonValue(value.payload)));
    case "approval_decision":
      return hasString(value, "runId")
        && hasString(value, "approvalId")
        && (value.behavior === "allow" || value.behavior === "deny");
    case "shutdown":
      return true;
    default:
      return false;
  }
}
