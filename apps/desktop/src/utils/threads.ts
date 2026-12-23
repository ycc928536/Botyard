import type { Project, ThreadItem, WorkspaceState } from "../types/app";

/** A plain chat with nothing typed, attached, queued or sent, which "新建对话" can reuse. */
export function findEmptyThread(project: Project, state: WorkspaceState): ThreadItem | undefined {
  return project.threads.find(thread =>
    !thread.team && !thread.botId && !thread.comparison && thread.workspaceMode !== "isolated" &&
    !state.drafts?.[thread.id] &&
    !state.attachments?.[thread.id]?.length &&
    !state.outbox?.[thread.id]?.length &&
    !state.runStateByThread[thread.id]?.transcript.some(item => item.tone === "user") &&
    !Object.values(state.taskRunsById).some(run => run.threadId === thread.id));
}

/** Records activity on a thread, which the sidebar shows as a relative time. */
export function touchThread(state: WorkspaceState, threadId: string, now = Date.now()): WorkspaceState {
  const stamp = (thread: ThreadItem) => thread.id === threadId ? { ...thread, updatedAt: now } : thread;
  return {
    ...state,
    chats: state.chats?.map(stamp),
    projects: state.projects.map(project => project.threads.some(thread => thread.id === threadId)
      ? { ...project, threads: project.threads.map(stamp) } : project)
  };
}

/** "Continue last session" must not pull another conversation into a resumed, group or policy-bound one. */
export function shouldContinueSession({ sessionId, team, policy }: { sessionId?: string; team?: boolean; policy?: boolean }) {
  return !sessionId && !team && !policy;
}
