import type { Team } from "../utils/team";
import type { PermissionMode } from "@app/protocol";

export type ApprovalState = "pending" | "approved" | "reverted";

export type RunStatus = "idle" | "queued" | "running" | "complete" | "error" | "cancelled";

export type TaskRunStatus = Exclude<RunStatus, "idle">;

export type TaskRun = {
  interrupted?: boolean;
  resumedFrom?: string;
  recoveryBlocked?: boolean;
  teamRecovery?: import("../utils/teamRecovery").TeamRecovery;
  checkpoint?: string;
  checkpointError?: string;
  botId?: string;
  id: string;
  threadId: string;
  prompt: string;
  cwd?: string;
  sessionId?: string;
  status: TaskRunStatus;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
  error?: string;
};

export type ThreadStatus = "active" | "idle" | "done";

export type ThreadItem = {
  summary?: string;
  comparison?: string;
  /** Legacy groups use the original thread id. */
  groupId?: string;
  projectId?: string;
  team?: Team;
  contextStart?: string;
  runtime?: "sdk" | "codex";
  botId?: string;
  /** A bot's main chat: listed under "Bots" instead of its project. */
  botMain?: boolean;
  id: string;
  title: string;
  age: string;
  status: ThreadStatus;
  cwd?: string;
  branch?: string;
  workspaceMode?: "shared" | "isolated";
};

export type Project = {
  archived?: boolean;
  lastThreadId?: string;
  pinned?: boolean;
  id: string;
  name: string;
  path?: string;
  threads: ThreadItem[];
};

/** One tool invocation, merged from its start, streamed output and result events. */
export type ToolCall = {
  scope?: string;
  worker?: string;
  /** toolUseId from the agent; pairs the result with the call. */
  id: string;
  name: string;
  /** Human-readable target: command, file path or search pattern. */
  target?: string;
  status: "running" | "done" | "error";
  /** Result text, capped to keep persisted state small. */
  output?: string;
  outputTruncated?: boolean;
  startedAt?: number;
  endedAt?: number;
  /** Line counts for file edits, computed from the tool input. */
  plus?: number;
  minus?: number;
};

export type TranscriptItem = {
  author?: string;
  /** Bot that produced this message; resolves its emoji avatar. Absent on older messages. */
  botId?: string;
  id: string;
  text: string;
  contextReferences?: string[];
  /** "team-notice" is a long-form coordinator message (the task breakdown); styled as a card, not a status pill. */
  tone?: "normal" | "subtle" | "team-notice" | "tool" | "error" | "user";
  /** Structured tool call; present on tool rows created by newer builds. */
  tool?: ToolCall;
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
  failoverId?: string;
  baseUrl: string;
  apiKey: string;
};

export type AppearanceSettings = {
  theme: "system" | "light" | "warm" | "rose-light" | "sage" | "dark" | "graphite" | "midnight" | "nord" | "forest" | "plum" | "contrast";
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
  permissionMode: PermissionMode;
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

export type EventStats = { total: number; tools: number; approvals: number; errors: number };
export type LiveEventSummary = {
  stats: EventStats;
  toolCount: number;
  editedFiles: string[];
  toolBreakdown: Record<string, number>;
};

// Preserve the live summary across state spreads, but omit it from JSON like raw events.
export const liveSummary = Symbol("liveSummary");

export type RunState = {
  activity?: import("../utils/activity").Activity[];
  contextUsage?: import("@app/protocol").ContextUsage;
  [liveSummary]?: LiveEventSummary;
  transcript: TranscriptItem[];
  events: unknown[];
  changedFiles: ChangedFile[];
  approval: ApprovalState;
  approvalActionPending?: boolean;
  approvalActionError?: string;
  /** A decision may have reached the sidecar but no acknowledgement came back; retrying could double-submit. */
  approvalActionStalled?: boolean;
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
  /** When the current run reported its session; drives the elapsed-time label. */
  runStartedAt?: number;
  /** Totals of the last finished run, shown as its closing summary. */
  lastRun?: { durationMs: number; tools: number; files: number; failed: boolean };
};

export type WorkspaceState = {
  drafts?: Record<string,string>;
  attachments?: Record<string,string[]>;
  outbox?: Record<string,{prompt:string; cwd?:string}[]>;
  codexModel?: string;
  codexEffort?: string;
  chats?: ThreadItem[];
  projects: Project[];
  activeThreadId: string;
  runStateByThread: Record<string, RunState>;
  taskRunsById: Record<string, TaskRun>;
};
