import type { Project, RunState, ThreadItem, WorkspaceState } from "../types/app";

export type ProjectAction = { id: string } & (
  { type: "rename"; name: string } | { type: "archive" | "restore" | "pin" }
);

export function visibleProjects(projects: Project[]) {
  return projects.filter(project => !project.archived)
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
}

export function hasWork(state: WorkspaceState, project: Project, waiting: Set<string>) {
  const linked = state.chats?.filter(chat => chat.projectId === project.id) ?? [];
  const ids = new Set([...project.threads, ...linked].map(thread => thread.id));
  if (Object.values(state.taskRunsById).some(task =>
    ids.has(task.threadId) && (task.status === "running" || task.status === "queued"))) return true;
  return [...ids].some(id => {
    const run = state.runStateByThread[id];
    return waiting.has(id) || run?.pendingApprovalId || run?.status === "running" || run?.status === "queued";
  });
}

/** A project change keeps visible history but starts a fresh execution context. */
export function resetChatContext(chat: ThreadItem, run?: RunState): { chat: ThreadItem; run: RunState } {
  const transcript = run?.transcript ?? [];
  const marker = {
    id: `context-${chat.id}-${transcript.length}`,
    text: chat.projectId ? "对话已迁移到聊天列表，后续消息将使用新上下文。" : "已解除项目关联，后续消息将使用新上下文。",
    tone: "subtle" as const
  };
  return {
    chat: { ...chat, summary: undefined, cwd: undefined, branch: undefined, workspaceMode: undefined,
      contextStart: transcript.length ? marker.id : undefined },
    run: { transcript: transcript.length ? [...transcript, marker] : [], status: "idle", events: [],
      changedFiles: [], approval: "pending", expandedFiles: false }
  };
}

export function changeProject(state: WorkspaceState, action: ProjectAction, waiting: Set<string>): WorkspaceState {
  const target = state.projects.find(project => project.id === action.id);
  if (!target) return state;
  const selected = target.threads.some(thread => thread.id === state.activeThreadId);
  let activeThreadId = state.activeThreadId;
  let patch: Partial<Project>;
  let next = state;
  switch (action.type) {
    case "archive":
      if (target.archived || hasWork(state, target, waiting)) return state;
      patch = { archived: true, lastThreadId: selected ? state.activeThreadId : target.lastThreadId };
      if (selected) activeThreadId = visibleProjects(state.projects).find(project => project !== target)?.threads[0]?.id ?? state.chats?.[0]?.id ?? "";
      if (state.chats?.some(chat => chat.projectId === target.id)) {
        const runStateByThread = { ...state.runStateByThread };
        const chats = state.chats.map(chat => {
          if (chat.projectId !== target.id) return chat;
          const reset = resetChatContext({ ...chat, projectId: undefined }, runStateByThread[chat.id]);
          runStateByThread[chat.id] = reset.run;
          return reset.chat;
        });
        next = { ...state, chats, runStateByThread };
      }
      break;
    case "restore": {
      const existingThread = target.threads.find(thread => thread.id === target.lastThreadId)
        ?? target.threads.find(thread => thread.status === "active")
        ?? target.threads[0];
      if (existingThread) {
        patch = { archived: false };
        activeThreadId = existingThread.id;
      } else {
        const fresh: ThreadItem = { id: `thread-local-${Date.now()}`, title: "新对话", age: "刚刚", updatedAt: Date.now(), status: "active" };
        patch = { archived: false, threads: [fresh], lastThreadId: fresh.id };
        activeThreadId = fresh.id;
      }
      break;
    }
    case "pin":
      patch = { pinned: !target.pinned };
      break;
    case "rename":
      if (!action.name.trim()) return state;
      patch = { name: action.name.trim() };
      break;
  }
  return { ...next, activeThreadId, projects: state.projects.map(project =>
    project === target ? { ...project, ...patch } : project) };
}
