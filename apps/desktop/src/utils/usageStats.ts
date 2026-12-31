import type { WorkspaceState } from "../types/app";
import { botRuntime } from "./botPolicy";
import { loadBots } from "./bots";

export type UsageRecord = {
  id: string;
  timestamp: number;
  threadId: string;
  projectName: string;
  engine: string;
  model: string;
  durationMs: number;
  /** This run's actual token consumption. Undefined means unknown — never a stand-in for 0. */
  costUsd?: number;
  tokens?: number;
  /**
   * Marks a record built on top of the real per-turn consumption. A record with no basis is from
   * before that fix and holds context occupancy instead — it must never be summed together with
   * turn-consumption records, so token aggregates only ever include `tokensBasis === "turn"`.
   */
  tokensBasis?: "turn";
  tools: number;
  files: number;
  failed: boolean;
};

const STORAGE_KEY = "am.usageLog";
const MAX_RECORDS = 1000;

export function loadUsageRecords(): UsageRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function recordUsageEntry(entry: UsageRecord): UsageRecord[] {
  const existing = loadUsageRecords();
  if (existing.some(item => item.id === entry.id)) return existing;
  const next = [entry, ...existing].slice(0, MAX_RECORDS);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch { /* ignore */ }
  return next;
}

export function clearUsageRecords(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch { /* ignore */ }
}

export type DayBucket = {
  day: string; // MM-DD
  runs: number;
  tokens: number;
  /** Whether at least one in-range record contributing to this day had a measurable token count; false means `tokens` is not a real zero. */
  tokensKnown: boolean;
  /** Whether every in-range record contributing to this day had a measurable token count; false means `tokens` understates the real total (show "at least `tokens`", not `tokens`). */
  tokensComplete: boolean;
};

export type RankedBucket = {
  name: string;
  runs: number;
  tokens: number;
  /** Whether at least one in-range record contributing to this row had a measurable token count; false means `tokens` is not a real zero. */
  tokensKnown: boolean;
  /** Whether every in-range record contributing to this row had a measurable token count; false means `tokens` understates the real total (show "at least `tokens`", not `tokens`). */
  tokensComplete: boolean;
  durationMs: number;
  failed: number;
};

export type UsageSummary = {
  totalRuns: number;
  successRate: number;
  reportedUsd?: number;
  totalTokens: number;
  /** Whether any in-range record actually reported a known token count; false means totalTokens is not a real zero. */
  tokensKnown: boolean;
  /** Whether any in-range record predates turn-consumption tracking (and so was excluded from totalTokens). */
  hasLegacyTokenRecords: boolean;
  /** Whether some, but not all, in-range turn-tracked records have unmeasurable tokens; true means totalTokens understates the real total (show "at least `totalTokens`", not `totalTokens`). */
  totalIncomplete: boolean;
  totalDurationMs: number;
  totalTools: number;
  byDay: DayBucket[];
  byModel: RankedBucket[];
  byProject: RankedBucket[];
};

function dayKey(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Merges persisted usage records with any historical task runs still in workspaceState. */
export function summarizeUsage(
  records: UsageRecord[],
  state: WorkspaceState,
  rangeDays: 7 | 30 = 7,
  now = Date.now()
): UsageSummary {
  const cutoff = now - rangeDays * 24 * 60 * 60 * 1000;
  const seen = new Set(records.map(r => r.id));

  const engineLabel = (bot: ReturnType<typeof loadBots>[number] | undefined, runtime: WorkspaceState["projects"][number]["threads"][number]["runtime"]) => {
    const engine = botRuntime(bot, runtime);
    return engine === "codex" ? "Codex" : engine === "agy" ? "Antigravity" : "Claude SDK";
  };
  const bots = loadBots();
  const botFor = (botId: string | undefined) => botId ? bots.find(item => item.id === botId) : undefined;

  // Build project lookup by threadId for historical task fallback.
  const threadProject = new Map<string, { projectName: string; engine: string }>();
  for (const project of state.projects) {
    for (const thread of project.threads) {
      threadProject.set(thread.id, { projectName: project.name, engine: engineLabel(botFor(thread.botId), thread.runtime) });
    }
  }
  for (const chat of state.chats ?? []) {
    const linked = state.projects.find(p => p.id === chat.projectId);
    threadProject.set(chat.id, {
      projectName: linked?.name ?? (chat.team ? "群聊" : "Bot 对话"),
      engine: engineLabel(botFor(chat.botId), chat.runtime)
    });
  }

  const combined: UsageRecord[] = [...records];
  const fallbackTasks = Object.values(state.taskRunsById)
    .filter(task => !seen.has(task.id) && (task.status === "complete" || task.status === "error"));
  // A thread's runStateByThread only ever holds its latest run's lastRun — never a per-task
  // history — so when several of a thread's tasks are missing from the persisted log (e.g. from
  // before the live-recording effect existed), only the most recently completed one may claim
  // that single snapshot's tokens/tools/files; an earlier one claiming the same numbers would
  // double- (or triple-) count a single run's usage across multiple historical records.
  const latestFallbackTaskId = new Map<string, string>();
  for (const task of fallbackTasks) {
    const timestamp = task.completedAt ?? task.startedAt ?? task.createdAt;
    const currentId = latestFallbackTaskId.get(task.threadId);
    const current = currentId ? state.taskRunsById[currentId] : undefined;
    const currentTimestamp = current ? (current.completedAt ?? current.startedAt ?? current.createdAt) : -Infinity;
    if (timestamp >= currentTimestamp) latestFallbackTaskId.set(task.threadId, task.id);
  }
  for (const task of fallbackTasks) {
    const meta = threadProject.get(task.threadId);
    const run = state.runStateByThread[task.threadId];
    const isLatestOnThread = latestFallbackTaskId.get(task.threadId) === task.id;
    const lastRun = isLatestOnThread ? run?.lastRun : undefined;
    combined.push({
      id: task.id,
      timestamp: task.completedAt ?? task.startedAt ?? task.createdAt,
      threadId: task.threadId,
      projectName: meta?.projectName ?? "未关联项目",
      engine: meta?.engine ?? "Claude SDK",
      model: run?.contextUsage?.model ?? meta?.engine ?? "默认模型",
      durationMs: task.completedAt && task.startedAt ? Math.max(0, task.completedAt - task.startedAt) : 0,
      costUsd: lastRun?.costUsd,
      tokens: lastRun?.tokensBasis === "turn" ? lastRun.tokens : undefined,
      ...(lastRun?.tokensBasis === "turn" ? { tokensBasis: "turn" as const } : {}),
      tools: lastRun?.tools ?? 0,
      files: lastRun?.files ?? 0,
      failed: task.status === "error"
    });
  }

  const inRange = combined.filter(item => item.timestamp >= cutoff);
  const totalRuns = inRange.length;
  const succeeded = inRange.filter(item => !item.failed).length;
  const totalDurationMs = inRange.reduce((sum, item) => sum + item.durationMs, 0);
  const totalTools = inRange.reduce((sum, item) => sum + item.tools, 0);
  const hasLegacyTokenRecords = inRange.some(item => item.tokensBasis !== "turn");

  // Token aggregates only ever include turn-consumption records; a legacy (context-occupancy)
  // record contributes to run counts, duration and tool counts, but never to a token total.
  const knownTokens = (item: UsageRecord) => item.tokensBasis === "turn" && typeof item.tokens === "number" ? item.tokens : undefined;
  let totalTokens = 0;
  let tokensKnown = false;
  // A turn-tracked record (distinct from a legacy one, already covered by hasLegacyTokenRecords)
  // whose own tokens just weren't measurable this time. If only some records are like this, the
  // total understates the real usage and must say so rather than presenting a plausible-looking
  // number as complete.
  let anyUnmeasuredTurnRecord = false;
  for (const item of inRange) {
    const tokens = knownTokens(item);
    if (tokens !== undefined) { totalTokens += tokens; tokensKnown = true; }
    else if (item.tokensBasis === "turn") anyUnmeasuredTurnRecord = true;
  }
  const totalIncomplete = tokensKnown && anyUnmeasuredTurnRecord;

  // Build ordered daily buckets across the window.
  const dayMap = new Map<string, DayBucket>();
  for (let offset = rangeDays - 1; offset >= 0; offset--) {
    const key = dayKey(now - offset * 24 * 60 * 60 * 1000);
    dayMap.set(key, { day: key, runs: 0, tokens: 0, tokensKnown: false, tokensComplete: true });
  }
  const modelMap = new Map<string, RankedBucket>();
  const projectMap = new Map<string, RankedBucket>();

  for (const item of inRange) {
    const measuredTokens = knownTokens(item);
    const tokens = measuredTokens ?? 0;
    const bucket = dayMap.get(dayKey(item.timestamp));
    if (bucket) {
      bucket.runs += 1;
      bucket.tokens += tokens;
      if (measuredTokens === undefined) bucket.tokensComplete = false;
      else bucket.tokensKnown = true;
    }
    const modelName = item.model || item.engine;
    const m = modelMap.get(modelName) ?? { name: modelName, runs: 0, tokens: 0, tokensKnown: false, tokensComplete: true, durationMs: 0, failed: 0 };
    m.runs += 1;
    m.tokens += tokens;
    if (measuredTokens === undefined) m.tokensComplete = false;
    else m.tokensKnown = true;
    m.durationMs += item.durationMs;
    if (item.failed) m.failed += 1;
    modelMap.set(modelName, m);

    const p = projectMap.get(item.projectName) ?? { name: item.projectName, runs: 0, tokens: 0, tokensKnown: false, tokensComplete: true, durationMs: 0, failed: 0 };
    p.runs += 1;
    p.tokens += tokens;
    if (measuredTokens === undefined) p.tokensComplete = false;
    else p.tokensKnown = true;
    p.durationMs += item.durationMs;
    if (item.failed) p.failed += 1;
    projectMap.set(item.projectName, p);
  }

  const rank = (map: Map<string, RankedBucket>) =>
    [...map.values()].sort((a, b) => b.runs - a.runs || b.tokens - a.tokens);

  return {
    totalRuns,
    successRate: totalRuns > 0 ? Math.round((succeeded / totalRuns) * 100) : 100,
    ...(inRange.some(r => Number.isFinite(r.costUsd)) && {
      reportedUsd: inRange.reduce((sum,r) => sum + (typeof r.costUsd === "number" && Number.isFinite(r.costUsd) ? r.costUsd : 0), 0)
    }),
    totalTokens,
    tokensKnown,
    hasLegacyTokenRecords,
    totalIncomplete,
    totalDurationMs,
    totalTools,
    byDay: [...dayMap.values()],
    byModel: rank(modelMap),
    byProject: rank(projectMap)
  };
}
