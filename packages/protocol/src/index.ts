export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export type ClaudeTurnRequest = {
  id?: string;
  prompt: string;
  cwd?: string;
  sessionId?: string;
  model?: string;
  fallbackModel?: string;
  baseUrl?: string;
  apiKey?: string;
  maxTurns?: number;
  allowedTools?: string[];
  disallowedTools?: string[];
  permissionMode?: string;
  systemPrompt?: string;
  mcpServers?: Record<string, ClaudeMcpServerConfig>;
  additionalDirectories?: string[];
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

export type ClaudeResultEvent = {
  type: "result";
  sessionId?: string;
  subtype: string;
  result?: string;
  errors?: string[];
  durationMs?: number;
  totalCostUsd?: number;
  usage?: JsonValue;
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
