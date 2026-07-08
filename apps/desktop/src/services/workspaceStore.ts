import { invoke } from "@tauri-apps/api/core";
import type {
  ApprovalState,
  ChangedFile,
  GitFilePatch,
  Project,
  RunState,
  RunStatus,
  ThreadItem,
  ThreadStatus,
  TranscriptItem,
  WorkspaceState
} from "../types/app";

const WORKSPACE_STATE_STORAGE_KEY = "codebench.workspaceState";

export function normalizeWorkspaceState(parsed: Partial<WorkspaceState>, defaults: WorkspaceState): WorkspaceState {
  const projects = normalizeProjects(parsed.projects, defaults.projects);
  const threadIds = new Set(projects.flatMap((project) => project.threads.map((thread) => thread.id)));
  const fallbackThreadId = projects[0]?.threads[0]?.id ?? defaults.activeThreadId;
  const activeThreadId =
    typeof parsed.activeThreadId === "string" && threadIds.has(parsed.activeThreadId)
      ? parsed.activeThreadId
      : fallbackThreadId;
  const runStateByThread = normalizeRunStateByThread(parsed.runStateByThread, defaults.runStateByThread, threadIds);

  return {
    projects,
    activeThreadId,
    runStateByThread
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
  } catch {
    return loadWorkspaceStateFallback(defaults);
  }
}

export async function persistWorkspaceState(state: WorkspaceState): Promise<void> {
  try {
    await invoke("save_workspace_state", { state });
  } catch {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(WORKSPACE_STATE_STORAGE_KEY, JSON.stringify(state));
  }
}

function normalizeProjects(value: unknown, defaults: Project[]): Project[] {
  if (!Array.isArray(value)) return defaults;

  const projects = value.flatMap((project, index): Project[] => {
    if (!project || typeof project !== "object" || Array.isArray(project)) return [];
    const record = project as Partial<Project>;
    const threads = normalizeThreads(record.threads);
    if (threads.length === 0) return [];

    return [{
      id: typeof record.id === "string" && record.id.trim() ? record.id : `project-${index}`,
      name: typeof record.name === "string" && record.name.trim() ? record.name : "Untitled Project",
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
      age: typeof record.age === "string" && record.age.trim() ? record.age : "刚刚",
      status: normalizeThreadStatus(record.status)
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
    transcript: normalizeTranscript(record.transcript),
    events: Array.isArray(record.events) ? record.events : [],
    changedFiles: normalizeChangedFiles(record.changedFiles),
    approval: normalizeApproval(record.approval),
    expandedFiles: typeof record.expandedFiles === "boolean" ? record.expandedFiles : false,
    status: status === "running" ? "idle" : status,
    error: typeof record.error === "string" ? record.error : undefined,
    pendingApprovalId: typeof record.pendingApprovalId === "string" ? record.pendingApprovalId : undefined,
    selectedPatchPath: typeof record.selectedPatchPath === "string" ? record.selectedPatchPath : undefined,
    selectedPatch: normalizeGitFilePatch(record.selectedPatch),
    selectedPatchError: typeof record.selectedPatchError === "string" ? record.selectedPatchError : undefined,
    sessionId: typeof record.sessionId === "string" ? record.sessionId : undefined
  };
}

function normalizeGitFilePatch(value: unknown): GitFilePatch | undefined {
  if (typeof value === "string") {
    return { sections: [{ title: "变更", patch: value }] };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  const sections = (value as { sections?: unknown }).sections;
  if (!Array.isArray(sections)) {
    return undefined;
  }

  return {
    sections: sections.flatMap((section) => {
      if (!section || typeof section !== "object" || Array.isArray(section)) return [];
      const record = section as Record<string, unknown>;
      if (typeof record.title !== "string" || typeof record.patch !== "string") return [];
      return [{ title: record.title, patch: record.patch }];
    })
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
      text: record.text,
      contextReferences: Array.isArray(record.contextReferences)
        ? record.contextReferences.filter((reference): reference is string => typeof reference === "string")
        : undefined,
      tone: record.tone === "normal" || record.tone === "subtle" || record.tone === "tool" || record.tone === "error" || record.tone === "user"
        ? record.tone
        : undefined
    }];
  });
}

function normalizeChangedFiles(value: unknown): ChangedFile[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((file): ChangedFile[] => {
    if (!file || typeof file !== "object" || Array.isArray(file)) return [];
    const record = file as Partial<ChangedFile>;
    if (typeof record.path !== "string") return [];

    return [{
      path: record.path,
      plus: typeof record.plus === "number" ? record.plus : 0,
      minus: typeof record.minus === "number" ? record.minus : 0,
      ...(isChangedFileStatus(record.status) ? { status: record.status } : {})
    }];
  });
}

function isChangedFileStatus(value: unknown): value is ChangedFile["status"] {
  return value === "unstaged" || value === "staged" || value === "mixed" || value === "untracked";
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
  return value === "running" || value === "complete" || value === "cancelled" || value === "error" || value === "idle" ? value : "idle";
}

function normalizeApproval(value: unknown): ApprovalState {
  return value === "approved" || value === "reverted" || value === "pending" ? value : "pending";
}
