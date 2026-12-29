import type { BotItem } from "@app/protocol";
import type { TaskRun, ThreadItem, WorkspaceState } from "../types/app";
import type { Bot } from "./bots";

export type AttentionItem = {
  key: string; kind: "approval" | "plan" | "interrupted" | "botItem";
  threadId?: string; botId?: string; title: string; detail: string; at?: number; task?: TaskRun;
};

export function attentionItems(input: {
  state: WorkspaceState; threads: ThreadItem[]; waiting: Set<string>;
  resumable: (task: TaskRun) => boolean; bots: Bot[]; botItems: Record<string, BotItem[]>;
}): AttentionItem[] {
  const { state, threads, waiting, resumable, bots, botItems } = input;
  const items: AttentionItem[] = [];

  for (const thread of threads) {
    const run = state.runStateByThread[thread.id];
    if (run?.pendingApprovalId) {
      items.push({
        key: "approval:" + thread.id, kind: "approval", threadId: thread.id,
        title: thread.title, detail: run.pendingApprovalMessage ?? "", at: thread.updatedAt,
      });
      continue;
    }
    if (waiting.has(thread.id)) {
      items.push({
        key: "plan:" + thread.id, kind: "plan", threadId: thread.id,
        title: thread.title, detail: "待确认分工", at: thread.updatedAt,
      });
      continue;
    }
    let latest: TaskRun | undefined;
    for (const candidate of Object.values(state.taskRunsById)) {
      if (candidate.threadId !== thread.id) continue;
      if (!latest || candidate.createdAt > latest.createdAt) latest = candidate;
    }
    if (latest?.interrupted && resumable(latest)) {
      items.push({
        key: "interrupted:" + thread.id, kind: "interrupted", threadId: thread.id,
        title: thread.title, detail: "已中断，可继续", at: thread.updatedAt, task: latest,
      });
    }
  }

  for (const bot of bots) {
    for (const item of botItems[bot.id] ?? []) {
      if (item.status !== "needs_you") continue;
      items.push({
        key: "botItem:" + bot.id + ":" + item.id, kind: "botItem", botId: bot.id,
        title: bot.name, detail: item.ask ?? item.title, at: Date.parse(item.updatedAt) || undefined,
      });
    }
  }

  return items;
}
