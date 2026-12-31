import { validRecovery } from "../utils/teamRecovery";
import { resetChatContext } from "../utils/projectActions";
import { normalizeTeam } from "../utils/team";
import { invoke } from "@tauri-apps/api/core";
import type {
  ApprovalDecision,
  ApprovalRecord,
  ApprovalState,
  Project,
  RunState,
  RunStatus,
  TaskRun,
  TaskRunStatus,
  ThreadItem,
  ThreadStatus,
  ToolCall,
  TranscriptItem,
  WorkspaceState
} from "../types/app";
import { normalizeChangedFiles, normalizeGitFilePatch } from "../utils/changedFiles";

const WORKSPACE_STATE_STORAGE_KEY = "codebench.workspaceState";

export function normalizeWorkspaceState(parsed: Partial<WorkspaceState>, defaults: WorkspaceState): WorkspaceState {
  const roots = normalizeThreads(parsed.chats);
  const source = normalizeProjects(parsed.projects, roots.length || (Array.isArray(parsed.projects) && !parsed.projects.length && parsed.activeThreadId === "") ? [] : defaults.projects);
  const available = new Set(source.filter(project => !project.archived).map(project => project.id));
  const migrated = new Set<string>();
  const chatsById = new Map<string, ThreadItem>();
  const usedIds = new Set(source.flatMap(project => project.threads.map(thread => thread.id)));
  for (const chat of roots) {
    usedIds.add(chat.id);
    if ((chat.projectId && !available.has(chat.projectId)) || chat.workspaceMode === "isolated") {
      migrated.add(chat.id);
      chatsById.set(chat.id, { ...chat, projectId: undefined });
    } else {
      chatsById.set(chat.id, chat);
    }
  }

  const projects = source.map(project => {
    const threads = project.threads.filter(thread => {
      if (!thread.team && !thread.botMain) return !chatsById.has(thread.id);
      if (!chatsById.has(thread.id)) {
        const projectId = project.archived || thread.workspaceMode === "isolated" ? undefined : project.id;
        chatsById.set(thread.id, { ...thread, projectId });
        migrated.add(thread.id);
      }
      return false;
    });
    if (!threads.length) {
      let id = `thread-${project.id}-default`;
      while (usedIds.has(id)) id += "-new";
      usedIds.add(id);
      threads.push({ id, title: "新对话", age: "刚刚", status: "active" });
    }
    const lastThreadId = threads.some(thread => thread.id === project.lastThreadId) ? project.lastThreadId : undefined;
    return { ...project, threads, lastThreadId };
  });
  const chats = [...chatsById.values()];
  const threadIds = new Set(projects.flatMap(project => project.threads.map(thread => thread.id)));
  const visibleIds = new Set(projects.filter(project => !project.archived).flatMap(project => project.threads.map(thread => thread.id)));
  for (const chat of chats) {
    threadIds.add(chat.id);
    visibleIds.add(chat.id);
  }
  const fallbackThreadId = visibleIds.values().next().value ?? "";
  const activeThreadId =
    typeof parsed.activeThreadId === "string" && visibleIds.has(parsed.activeThreadId)
      ? parsed.activeThreadId
      : fallbackThreadId;
  const runStateByThread = normalizeRunStateByThread(parsed.runStateByThread, defaults.runStateByThread, threadIds);
  for (const [index, chat] of chats.entries()) {
    if (!migrated.has(chat.id)) continue;
    const reset = resetChatContext(chat, runStateByThread[chat.id]);
    chats[index] = reset.chat;
    runStateByThread[chat.id] = reset.run;
  }
  const taskRunsById = normalizeTaskRuns(parsed.taskRunsById, threadIds);
  const latest = new Map<string,TaskRun>();
  for (const task of Object.values(taskRunsById)) {
    if ((latest.get(task.threadId)?.createdAt ?? -Infinity)<task.createdAt) latest.set(task.threadId,task);
  }
  for (const task of latest.values()) {
    if (!task.interrupted || migrated.has(task.threadId)) continue;
    const run=runStateByThread[task.threadId];
    // A provider result may have arrived just before shutdown, during post-run Git inspection.
    if (run.status==="complete" && !task.teamRecovery && !task.recoveryBlocked &&
        parsed.taskRunsById?.[task.id]?.status==="running") {
      task.status="complete";
      delete task.interrupted;
      delete task.error;
      continue;
    }
    runStateByThread[task.threadId]={...run,status:"error",error:task.error,pendingApprovalId:undefined};
  }
  for (const taskRun of Object.values(taskRunsById)) {
    if (taskRun.status !== "queued") continue;
    if (migrated.has(taskRun.threadId) || !visibleIds.has(taskRun.threadId) || latest.get(taskRun.threadId)!==taskRun) {
      taskRun.status = "cancelled";
      continue;
    }
    runStateByThread[taskRun.threadId] = { ...runStateByThread[taskRun.threadId], status: "queued" };
  }

  return {
    projects,
    chats,
    activeThreadId,
    runStateByThread,
    ...(typeof parsed.codexModel === "string" && { codexModel: parsed.codexModel }),
    ...(typeof parsed.codexEffort === "string" && { codexEffort: parsed.codexEffort }),
    ...(typeof parsed.agyModel === "string" && { agyModel: parsed.agyModel }),
    ...(parsed.drafts && {drafts: Object.fromEntries(Object.entries(parsed.drafts).filter(([id,v]) => threadIds.has(id) && typeof v === "string"))}),
    ...(parsed.attachments && {attachments: Object.fromEntries(Object.entries(parsed.attachments).filter(([id,v]) => threadIds.has(id) && Array.isArray(v) && v.every(x => typeof x === "string")))}),
    ...(parsed.outbox && {outbox: Object.fromEntries(Object.entries(parsed.outbox).filter(([id,v]) => threadIds.has(id) && Array.isArray(v) && v.every(x => typeof x?.prompt === "string" && x.prompt.trim())))}),
    taskRunsById
  };
}

export function loadWorkspaceStateFallback(defaults: WorkspaceState): WorkspaceState {
  if (typeof window === "undefined") return defaults;

  try {
    const rawState = window.localStorage.getItem(WORKSPACE_STATE_STORAGE_KEY);
    return rawState ? normalizeWorkspaceState(JSON.parse(rawState) as Partial<WorkspaceState>, defaults) : defaults;
  } catch {
    return defaults;
  }
}

export async function loadWorkspaceState(defaults: WorkspaceState): Promise<WorkspaceState> {
  try {
    const state = await invoke<Partial<WorkspaceState> | null>("load_workspace_state");
    return state ? normalizeWorkspaceState(state, defaults) : loadWorkspaceStateFallback(defaults);
  } catch (error) {
    // Showing defaults here would soon save them over the conversations that could not be read.
    if (typeof window !== "undefined" && window.__TAURI_INTERNALS__) {
      throw Error("无法读取聊天记录。", { cause: error });
    }
    return loadWorkspaceStateFallback(defaults);
  }
}

/** What the database already holds, so a save only sends the conversations that changed. */
let savedRuns = new Map<string, RunState>();

export function resetSavedWorkspaceRuns(): void {
  savedRuns = new Map();
}

function stripTransientRunState(run: RunState): RunState {
  return {
    ...run,
    events: [],
    pendingApprovalId: undefined,
    pendingApprovalMessage: undefined,
    pendingApprovalToolName: undefined,
    pendingApprovalInput: undefined,
    pendingApprovalDetails: undefined,
    approvalQueue: undefined,
    approvalActionPending: undefined,
    approvalActionError: undefined,
    approvalActionStalled: undefined
  };
}

export async function persistWorkspaceState(state: WorkspaceState): Promise<void> {
  // Live inspector events and the in-flight approval's raw input/queue are transient and process-local.
  const { runStateByThread, ...base } = state;
  const current = new Map(Object.entries(runStateByThread));
  const changedEntries = Object.entries(runStateByThread).filter(([id, run]) => savedRuns.get(id) !== run);
  const changed = Object.fromEntries(changedEntries.map(([id, run]) => [id, stripTransientRunState(run)]));
  try {
    await invoke("save_workspace_state", { state: base, changed, threadIds: [...current.keys()] });
    savedRuns = current;
  } catch (error) {
    // A stale SQLite queue would shadow the fallback on desktop and replay the task.
    if (typeof window!=="undefined" && window.__TAURI_INTERNALS__) {
      throw Error("无法保存任务进度，请检查本地存储后重试。", {cause:error});
    }
    console.error("保存工作区状态失败，已回退到本地存储:", error);
    if (typeof window === "undefined") return;
    const persisted: WorkspaceState = {
      ...base,
      runStateByThread: Object.fromEntries(Object.entries(runStateByThread).map(([id, run]) => [id, stripTransientRunState(run)]))
    };
    window.localStorage.setItem(WORKSPACE_STATE_STORAGE_KEY, JSON.stringify(persisted));
  }
}

function normalizeProjects(value: unknown, defaults: Project[]): Project[] {
  if (!Array.isArray(value)) return defaults;

  const projects = value.flatMap((project, index): Project[] => {
    if (!project || typeof project !== "object" || Array.isArray(project)) return [];
    const record = project as Partial<Project>;
    const threads = normalizeThreads(record.threads);
    if (!threads.length && !Array.isArray(record.threads)) return [];

    return [{
      id: typeof record.id === "string" && record.id.trim() ? record.id : `project-${index}`,
      ...(typeof record.lastThreadId === "string" && threads.some(thread => thread.id === record.lastThreadId) ? { lastThreadId: record.lastThreadId } : {}),
      ...(record.archived === true ? { archived: true } : {}),
      ...(record.pinned === true ? { pinned: true } : {}),
      name: record.id === "codebench" && (record.name === "Codebench" || record.name === "AgentMatrix") ? "Botyard"
        : typeof record.name === "string" && record.name.trim() ? record.name : "Untitled Project",
      path: typeof record.path === "string" && record.path.trim() ? record.path : undefined,
      threads
    }];
  });

  return projects.length > 0 ? projects : defaults;
}

function normalizeThreads(value: unknown): ThreadItem[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((thread, index): ThreadItem[] => {
    if (!thread || typeof thread !== "object" || Array.isArray(thread)) return [];
    const record = thread as Partial<ThreadItem>;

    return [{
      id: typeof record.id === "string" && record.id.trim() ? record.id : `thread-${index}`,
      title: typeof record.title === "string" && record.title.trim() ? record.title : "新对话",
      ...(record.pinned === true && { pinned: true }),
      ...(record.favorite === true && { favorite: true }),
      ...(Array.isArray(record.tags) && { tags: record.tags.filter(tag => typeof tag === "string").slice(0, 8) }),
      age: typeof record.age === "string" && record.age.trim() ? record.age : "刚刚",
      status: normalizeThreadStatus(record.status),
      ...(Number.isFinite(record.updatedAt) && { updatedAt: record.updatedAt }),
      team: normalizeTeam(record.team),
      ...(typeof record.summary === "string" && {summary: record.summary}),
      ...(typeof record.chatSummary?.text === "string" && typeof record.chatSummary.until === "string"
        ? { chatSummary: { text: record.chatSummary.text, until: record.chatSummary.until } } : {}),
      ...(typeof record.comparison === "string" && {comparison: record.comparison}),
      ...(typeof record.groupId === "string" && record.groupId.trim() ? { groupId: record.groupId } : {}),
      ...(typeof record.projectId === "string" && record.projectId.trim() ? { projectId: record.projectId } : {}),
      ...(typeof record.contextStart === "string" ? { contextStart: record.contextStart } : {}),
      ...(record.runtime === "codex" || record.runtime === "agy" ? { runtime: record.runtime } : {}),
      ...(typeof record.botId === "string" && record.botId ? { botId: record.botId } : {}),
      ...(record.botMain === true && typeof record.botId === "string" && record.botId ? { botMain: true } : {}),
      ...(typeof record.cwd === "string" ? { cwd: record.cwd } : {}),
      ...(typeof record.branch === "string" ? { branch: record.branch } : {}),
      ...(record.workspaceMode === "shared" || record.workspaceMode === "isolated" ? { workspaceMode: record.workspaceMode } : {})
    }];
  });
}

function normalizeRunStateByThread(
  value: unknown,
  defaults: Record<string, RunState>,
  threadIds: Set<string>
): Record<string, RunState> {
  const states: Record<string, RunState> = {};
  const record = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

  for (const threadId of threadIds) {
    states[threadId] = normalizeRunState(record[threadId], defaults[threadId]);
  }

  return states;
}

function normalizeRunState(value: unknown, fallback?: RunState): RunState {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return fallback ?? emptyRunState();
  }

  const record = value as Partial<RunState>;
  const status = normalizeRunStatus(record.status);

  return {
    ...(record.contextUsage && Number.isSafeInteger(record.contextUsage.totalTokens) && record.contextUsage.totalTokens >= 0
      && Number.isSafeInteger(record.contextUsage.maxTokens) && record.contextUsage.maxTokens > 0
      && typeof record.contextUsage.model === "string" ? {contextUsage:record.contextUsage} : {}),
    transcript: normalizeTranscript(record.transcript),
    events: Array.isArray(record.events) ? record.events : [],
    changedFiles: normalizeChangedFiles(record.changedFiles),
    approval: normalizeApproval(record.approval),
    ...(normalizeLastRun(record.lastRun) ? { lastRun: normalizeLastRun(record.lastRun) } : {}),
    expandedFiles: typeof record.expandedFiles === "boolean" ? record.expandedFiles : false,
    status: status === "running" || status === "queued" ? "idle" : status,
    error: typeof record.error === "string" ? record.error : undefined,
    // Approval IDs belong to the old process and cannot survive a restart.
    selectedPatchPath: typeof record.selectedPatchPath === "string" ? record.selectedPatchPath : undefined,
    selectedPatch: normalizeGitFilePatch(record.selectedPatch),
    selectedPatchError: typeof record.selectedPatchError === "string" ? record.selectedPatchError : undefined,
    sessionId: typeof record.sessionId === "string" ? record.sessionId : undefined
  };
}

function normalizeToolCall(value: unknown): ToolCall | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string" || typeof record.name !== "string") return undefined;
  const text = (key: string) => typeof record[key] === "string" ? record[key] as string : undefined;
  const count = (key: string) => typeof record[key] === "number" && Number.isFinite(record[key]) ? record[key] as number : undefined;
  return {
    id: record.id,
    name: record.name,
    scope: text("scope"), worker: text("worker"),
    target: text("target"),
    // "running" is kept; the transcript shows it as interrupted once the run is no longer active.
    status: record.status === "error" || record.status === "running" ? record.status : "done",
    output: text("output"),
    outputTruncated: record.outputTruncated === true || undefined,
    startedAt: count("startedAt"),
    endedAt: count("endedAt"),
    plus: count("plus"),
    minus: count("minus")
  };
}

function normalizeTranscript(value: unknown): TranscriptItem[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((message, index): TranscriptItem[] => {
    if (!message || typeof message !== "object" || Array.isArray(message)) return [];
    const record = message as Partial<TranscriptItem>;
    if (typeof record.text !== "string") return [];

    return [{
      id: typeof record.id === "string" && record.id.trim() ? record.id : `message-${index}`,
      ...(Number.isFinite(record.timestamp) && { timestamp: record.timestamp }),
      text: record.text,
      author: typeof record.author === "string" ? record.author.trim() || undefined : undefined,
      botId: typeof record.botId === "string" && record.botId ? record.botId : undefined,
      contextReferences: Array.isArray(record.contextReferences)
        ? record.contextReferences.filter((reference): reference is string => typeof reference === "string")
        : undefined,
      tone: record.tone === "team-notice" || record.tone === "normal" || record.tone === "subtle" || record.tone === "tool" || record.tone === "error" || record.tone === "user"
        ? record.tone
        : undefined,
      tool: record.tone === "tool" ? normalizeToolCall(record.tool) : undefined,
      approval: normalizeApprovalRecord(record.approval),
      ...(record.subagent === true && { subagent: true as const }),
      ...(normalizeTranscriptMeta(record.meta) ? { meta: normalizeTranscriptMeta(record.meta) } : {})
    }];
  });
}

function normalizeTranscriptMeta(value: unknown): TranscriptItem["meta"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (record.profile !== undefined && typeof record.profile !== "string") return undefined;
  if (record.effort !== undefined && typeof record.effort !== "string") return undefined;
  if (record.profile === undefined && record.effort === undefined) return undefined;
  return {
    ...(typeof record.profile === "string" ? { profile: record.profile } : {}),
    ...(typeof record.effort === "string" ? { effort: record.effort } : {})
  };
}

function normalizeApprovalRecord(value: unknown): ApprovalRecord | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Partial<ApprovalRecord>;
  if (typeof record.id !== "string" || !record.id.trim()) return undefined;
  if (typeof record.toolName !== "string" || typeof record.summary !== "string") return undefined;
  const decision = normalizeApprovalDecision(record.decision);
  if (!decision) return undefined;
  return { id: record.id, toolName: record.toolName, summary: record.summary, decision };
}

function normalizeApprovalDecision(value: unknown): ApprovalDecision | undefined {
  if (value === "allowed" || value === "denied" || value === "expired") return value;
  // A run that never settled this approval before the app closed leaves it stuck; it cannot still be pending.
  if (value === "pending") return "expired";
  return undefined;
}

function normalizeLastRun(value: unknown): RunState["lastRun"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const { durationMs, tools, files, failed, finishedAt, tokens, tokensBasis, contextPct } = record;
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0) return undefined;
  if (typeof tools !== "number" || !Number.isFinite(tools) || tools < 0) return undefined;
  if (typeof files !== "number" || !Number.isFinite(files) || files < 0) return undefined;
  if (typeof failed !== "boolean") return undefined;
  // A persisted `tokens` with no `tokensBasis: "turn"` alongside it predates turn-consumption
  // tracking and is context occupancy, not this run's real consumption — never surface it as tokens.
  const hasTurnTokens = tokensBasis === "turn" && typeof tokens === "number" && Number.isFinite(tokens) && tokens >= 0;
  return {
    durationMs, tools, files, failed,
    ...(typeof record.costUsd === "number" && Number.isFinite(record.costUsd) && record.costUsd >= 0 && { costUsd: record.costUsd }),
    ...(typeof finishedAt === "number" && Number.isFinite(finishedAt) && finishedAt >= 0 ? { finishedAt } : {}),
    ...(hasTurnTokens ? { tokens, tokensBasis: "turn" as const } : {}),
    ...(typeof contextPct === "number" && Number.isFinite(contextPct) && contextPct >= 0 ? { contextPct } : {})
  };
}

function emptyRunState(): RunState {
  return {
    transcript: [],
    events: [],
    changedFiles: [],
    approval: "pending",
    expandedFiles: false,
    selectedPatch: undefined,
    selectedPatchError: undefined,
    selectedPatchPath: undefined,
    status: "idle"
  };
}

function normalizeThreadStatus(value: unknown): ThreadStatus {
  return value === "active" || value === "done" || value === "idle" ? value : "idle";
}

function normalizeRunStatus(value: unknown): RunStatus {
  return value === "queued" || value === "running" || value === "complete" || value === "cancelled" || value === "error" || value === "idle" ? value : "idle";
}

function normalizeTaskRuns(value: unknown, threadIds: Set<string>): Record<string, TaskRun> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};

  return Object.entries(value as Record<string, unknown>).reduce<Record<string, TaskRun>>((runs, [id, value]) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return runs;
    const record = value as Partial<TaskRun>;
    if (!id.trim() || record.id !== id || typeof record.threadId !== "string" || !threadIds.has(record.threadId)) return runs;
    const createdAt = record.createdAt;
    if (typeof record.prompt !== "string" || !record.prompt.trim() || typeof createdAt !== "number" || !Number.isFinite(createdAt)) return runs;
    const status = normalizeTaskRunStatus(record.status);
    const saved=record.teamRecovery;
    const corrupt=saved!==undefined && !validRecovery(saved);
    const interrupted = status==="running" || (status==="complete" && saved?.pending) ||
      (status==="queued" && (corrupt || !!saved || !!record.resumedFrom || record.startedAt!==undefined));
    runs[id] = {
      id,
      threadId: record.threadId,
      prompt: record.prompt,
      ...(typeof record.checkpoint === "string" && {checkpoint: record.checkpoint}),
      ...(typeof record.checkpointError === "string" && {checkpointError: record.checkpointError}),
      ...(typeof record.botId === "string" && record.botId ? { botId: record.botId } : {}),
      ...(typeof record.cwd === "string" && record.cwd.trim() ? { cwd: record.cwd } : {}),
      ...(typeof record.sessionId === "string" && record.sessionId.trim() ? { sessionId: record.sessionId } : {}),
      ...(typeof record.resumedFrom==="string" && {resumedFrom:record.resumedFrom}),
      ...(saved && !corrupt && {teamRecovery:saved}),
      ...((record.recoveryBlocked===true || corrupt) && {recoveryBlocked:true}),
      ...((interrupted || record.interrupted===true) && {interrupted:true}),
      status: interrupted ? "error" : status,
      createdAt,
      ...(typeof record.startedAt === "number" && Number.isFinite(record.startedAt) ? { startedAt: record.startedAt } : {}),
      ...(typeof record.completedAt === "number" && Number.isFinite(record.completedAt) ? { completedAt: record.completedAt } : {}),
      ...(interrupted ? {error:corrupt ? "进度记录不完整，请核对后重试。" :
        saved?.pending ? "分工待确认，尚未执行。" : "上次运行中断，未自动重跑。"} :
        typeof record.error === "string" ? { error: record.error } : {})
    };
    return runs;
  }, {});
}

function normalizeTaskRunStatus(value: unknown): TaskRunStatus {
  return value === "queued" || value === "running" || value === "complete" || value === "cancelled" || value === "error"
    ? value
    : "error";
}

function normalizeApproval(value: unknown): ApprovalState {
  return value === "approved" || value === "reverted" || value === "pending" ? value : "pending";
}
