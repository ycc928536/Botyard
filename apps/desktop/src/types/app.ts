export type ApprovalState = "pending" | "approved" | "reverted";

export type RunStatus = "idle" | "running" | "complete" | "error" | "cancelled";

export type ThreadStatus = "active" | "idle" | "done";

export type ThreadItem = {
  id: string;
  title: string;
  age: string;
  status: ThreadStatus;
};

export type Project = {
  id: string;
  name: string;
  path?: string;
  threads: ThreadItem[];
};

export type TranscriptItem = {
  id: string;
  text: string;
  contextReferences?: string[];
  tone?: "normal" | "subtle" | "tool" | "error" | "user";
};

export type ChangedFile = {
  path: string;
  plus: number;
  minus: number;
  status?: "unstaged" | "staged" | "mixed" | "untracked";
};

export type GitFilePatchSection = {
  title: string;
  patch: string;
};

export type GitFilePatch = {
  sections: GitFilePatchSection[];
};

export type ModelProfile = {
  id: string;
  name: string;
  model: string;
  fallbackModel: string;
  baseUrl: string;
  apiKey: string;
};

export type AppearanceSettings = {
  theme: "system" | "light" | "dark" | "graphite" | "midnight" | "warm" | "contrast";
  accentColor: string;
  fontSize: "small" | "normal" | "large";
  compactMode: boolean;
};

export type McpServerConfig = {
  id: string;
  name: string;
  command: string;
  env: string;
  enabled: boolean;
};

export type RunSettings = {
  activeModelProfileId: string;
  modelProfiles: ModelProfile[];
  appearance: AppearanceSettings;
  mcpServers: McpServerConfig[];
  cwd: string;
  maxTurns: number;
  permissionMode: string;
  allowedTools: string;
  disallowedTools: string;
  systemPrompt: string;
  additionalDirectories: string;
  tools: string;
  toolAliases: string;
  agent: string;
  agents: string;
  forwardSubagentText: boolean;
  agentProgressSummaries: boolean;
  continueSession: boolean;
  forkSession: boolean;
  resumeSessionAt: string;
  persistSession: boolean;
  enableFileCheckpointing: boolean;
  sandbox: string;
  thinking: string;
  effort: string;
  maxThinkingTokens: string;
  maxBudgetUsd: string;
  taskBudgetTotal: string;
  plugins: string;
  skills: string;
  settingsJson: string;
  managedSettingsJson: string;
  settingSources: string;
  promptSuggestions: boolean;
  includeHookEvents: boolean;
  debug: boolean;
  debugFile: string;
  extraArgs: string;
  betas: string;
  pathToClaudeCodeExecutable: string;
  executable: string;
  executableArgs: string;
  outputFormat: string;
  toolConfig: string;
  permissionPromptToolName: string;
  planModeInstructions: string;
  sdkOptionsJson: string;
};

export type RunSettingsUpdater = RunSettings | ((settings: RunSettings) => RunSettings);

export type RunState = {
  transcript: TranscriptItem[];
  events: unknown[];
  changedFiles: ChangedFile[];
  approval: ApprovalState;
  approvalActionPending?: boolean;
  approvalActionError?: string;
  expandedFiles: boolean;
  status: RunStatus;
  error?: string;
  pendingApprovalId?: string;
  pendingApprovalMessage?: string;
  pendingApprovalToolName?: string;
  selectedPatchPath?: string;
  selectedPatch?: GitFilePatch;
  selectedPatchError?: string;
  sessionId?: string;
  /** Servers actually invoked this run, parsed from mcp__<server>__<tool> tool names. */
  mcpActivity?: Record<string, number>;
};

export type WorkspaceState = {
  projects: Project[];
  activeThreadId: string;
  runStateByThread: Record<string, RunState>;
};
