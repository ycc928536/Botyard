import type { RunState, WorkspaceState } from "../types/app";
import { changeProject, visibleProjects } from "./projectActions";

export function groupThreads(state: WorkspaceState, groupId: string) {
  return state.chats?.filter(item => item.team && (item.groupId ?? item.id) === groupId) ?? [];
}

export function groupBlocked(state: WorkspaceState, ids: Set<string>, waiting: Set<string>) {
  for (const id of ids) {
    const run = state.runStateByThread[id];
    if (waiting.has(id) || run?.pendingApprovalId || run?.status === "running" || run?.status === "queued") return true;
  }
  return Object.values(state.taskRunsById).some(task => ids.has(task.threadId) &&
    (task.status === "running" || task.status === "queued"));
}

export function withoutSessions<T>(records: Record<string, T>, ids: Set<string>) {
  return Object.fromEntries(Object.entries(records).filter(([id]) => !ids.has(id)));
}

export function deleteGroup(state: WorkspaceState, groupId: string, waiting: Set<string>) {
  const ids = new Set(groupThreads(state, groupId).map(item => item.id));
  if (!ids.size || groupBlocked(state, ids, waiting)) return state;
  return removeSessions(state, ids);
}

export function deleteGroupSession(state: WorkspaceState, id: string, waiting: Set<string>, freshId: string, empty: RunState) {
  const item = state.chats?.find(chat => chat.id === id);
  const ids = new Set([id]);
  if (!item || state.outbox?.[id]?.length || groupBlocked(state, ids, waiting)) return state;
  if (!item.team) return item.botId || item.botMain ? state : removeSessions(state, ids);
  const groupId = item.groupId ?? id;
  const sibling = groupThreads(state, groupId).find(chat => chat.id !== id);
  const next = removeSessions(state, ids);
  if (state.activeThreadId === id) next.activeThreadId = sibling?.id ?? freshId;
  if (!sibling) {
    next.chats.unshift({ id: freshId, groupId, team: item.team, projectId: item.projectId,
      runtime: item.runtime, title: "会话 1", age: "刚刚", status: "active" });
    next.runStateByThread[freshId] = { ...empty, transcript: [] };
  }
  return next;
}

export function deleteProjectSession(state: WorkspaceState, id: string, waiting: Set<string>, freshId: string, empty: RunState) {
  const owner = state.projects.find(project => project.threads.some(thread => thread.id === id));
  const ids = new Set([id]);
  if (!owner || state.outbox?.[id]?.length || groupBlocked(state, ids, waiting)) return state;
  const threads = owner.threads.filter(thread => thread.id !== id);
  const next = removeSessions(state, ids);
  if (!threads.length) {
    threads.push({ id: freshId, title: "新对话", age: "刚刚", status: "active" });
    next.runStateByThread[freshId] = { ...empty, transcript: [] };
  }
  const fallback = threads[0].id;
  if (state.activeThreadId === id) next.activeThreadId = fallback;
  next.projects = state.projects.map(project => project !== owner ? project : {
    ...project, threads, lastThreadId: owner.lastThreadId === id ? fallback : owner.lastThreadId
  });
  return next;
}

export function deleteProject(state: WorkspaceState, id: string, waiting: Set<string>): WorkspaceState {
  const project = state.projects.find(item => item.id === id);
  if (!project || project.threads.some(thread => state.outbox?.[thread.id]?.length)) return state;
  // Reuse the project switch and linked chat detachment before dropping its history.
  const detached = changeProject(state, {type:"archive", id}, waiting);
  if (detached === state) return state;
  const next = removeSessions(detached, new Set(project.threads.map(thread => thread.id)));
  next.projects = detached.projects.filter(item => item.id !== id);
  return next;
}

function removeSessions(state: WorkspaceState, ids: Set<string>) {
  const chats = state.chats?.filter(item => !ids.has(item.id)) ?? [];
  return { ...state, chats,
    drafts: state.drafts && withoutSessions(state.drafts, ids),
    attachments: state.attachments && withoutSessions(state.attachments, ids),
    outbox: state.outbox && withoutSessions(state.outbox, ids),
    activeThreadId: ids.has(state.activeThreadId)
      ? chats[0]?.id ?? visibleProjects(state.projects)[0]?.threads[0]?.id ?? "" : state.activeThreadId,
    runStateByThread: withoutSessions(state.runStateByThread, ids),
    taskRunsById: Object.fromEntries(Object.entries(state.taskRunsById).filter(([, task]) => !ids.has(task.threadId)))
  };
}
