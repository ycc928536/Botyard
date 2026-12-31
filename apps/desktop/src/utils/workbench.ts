import type { WorkspaceState, ThreadItem, RunState, TaskRun } from "../types/app";
import { createUserMessage } from "./transcript";

export function enqueueTurn(state: WorkspaceState, thread: ThreadItem, prompt: string, cwd?: string): WorkspaceState {
  const id = crypto.randomUUID();
  const previous = state.runStateByThread[thread.id];
  const task: TaskRun = { id, threadId: thread.id, prompt, cwd, botId: thread.botId,
    sessionId: previous?.sessionId, status: "queued", createdAt: Date.now() };
  const run: RunState = { status: "queued", approval: "pending", expandedFiles: false,
    events: [], changedFiles: [], transcript: [...previous?.transcript ?? [], createUserMessage(prompt)] };
  return { ...state, taskRunsById: { ...state.taskRunsById, [id]: task },
    runStateByThread: { ...state.runStateByThread, [thread.id]: run } };
}

export function advance(state: WorkspaceState, waiting: Set<string>, resume?: string) {
  let next = state;
  const active = new Set(Object.values(state.taskRunsById).filter(t=>t.status==="running" || t.status==="queued").map(t=>t.threadId));
  for (const project of [...state.projects.filter(p => !p.archived), { threads: state.chats ?? [], path: undefined }]) {
    for (const thread of project.threads) {
      const id = thread.id;
      const queue = state.outbox?.[id];
      const run = state.runStateByThread[id];
      if (!queue?.length || !run || active.has(id) || waiting.has(id) || run.pendingApprovalId) continue;
      if(queue[0].dueAt && queue[0].dueAt>Date.now())continue;
      if (resume ? id !== resume || ["queued","running"].includes(run.status) : run.status !== "complete") continue;
      const cwd = thread.cwd ?? project.path ?? state.projects.find(p => !p.archived && p.id === thread.projectId)?.path;
      if (queue[0].cwd !== cwd) continue;
      next = enqueueTurn(next, thread, queue[0].prompt, cwd);
      next.outbox = { ...next.outbox, [id]: queue.slice(1) };
    }
  }
  return next;
}
