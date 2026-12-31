/**
 * Turns a raw per-run usage payload into this turn's actual token consumption, as opposed to
 * `ContextUsage.totalTokens` (how full the context window is right now) which the old code used
 * as a stand-in and which does not reflect what a turn actually spent.
 *
 * Claude's `modelUsage` and Codex's `usage` are both cumulative for the life of the underlying
 * process (a `query()` call, or a resumed Codex thread) rather than per turn, and a resumed
 * session's first report already carries the whole earlier total. So both are tracked by diffing
 * against the last cumulative total seen for that thread+engine, persisted across app restarts.
 * agy's usage is already turn-scoped and needs no diffing.
 */

const SNAPSHOT_KEY = "am.usageTokenSnapshots";

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function loadSnapshots(): Record<string, number> {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveSnapshot(key: string, cumulative: number): void {
  try {
    const snapshots = loadSnapshots();
    snapshots[key] = cumulative;
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshots));
  } catch { /* ignore */ }
}

/**
 * Diffs `cumulative` against the last snapshot recorded for this key, then updates it. A fresh
 * session never diffs against a leftover snapshot under the same key (e.g. a chat-only thread,
 * or a thread whose requests never carry a session id, starts a brand-new engine session on
 * every turn, so a snapshot saved by an *earlier* such session must never be subtracted from a
 * *later, unrelated* one sharing the same key) — it always starts at the raw cumulative value.
 */
function diffAgainstSnapshot(key: string, cumulative: number, freshSession: boolean): number | undefined {
  const previous = freshSession ? undefined : loadSnapshots()[key];
  saveSnapshot(key, cumulative);
  if (previous === undefined) {
    // A brand-new session with no prior local baseline genuinely starts at zero; a resumed
    // session's first local observation may already carry a long history, so it is unknown.
    return freshSession ? cumulative : undefined;
  }
  const delta = cumulative - previous;
  return delta >= 0 ? delta : undefined;
}

/** Sums every model's token usage in a Claude Agent SDK `modelUsage` map. Returns undefined when nothing usable is present. */
export function sumClaudeModelUsage(modelUsage: unknown): number | undefined {
  const record = asRecord(modelUsage);
  if (!record) return undefined;
  let total = 0;
  let sawAny = false;
  for (const entry of Object.values(record)) {
    const model = asRecord(entry);
    if (!model) continue;
    sawAny = true;
    total += num(model.inputTokens) + num(model.outputTokens) + num(model.cacheReadInputTokens) + num(model.cacheCreationInputTokens);
  }
  return sawAny ? total : undefined;
}

/** Sums a Codex `turn.completed` usage object (snake_case, per the Codex CLI's JSON event stream). */
export function sumCodexUsage(usage: unknown): number | undefined {
  const record = asRecord(usage);
  if (!record) return undefined;
  const input = record.input_tokens;
  const output = record.output_tokens;
  if (typeof input !== "number" && typeof output !== "number") return undefined;
  return num(input) + num(output);
}

/** agy's usage is already scoped to this turn: no diffing needed. */
export function agyTurnTokens(usage: unknown): number | undefined {
  const record = asRecord(usage);
  if (!record) return undefined;
  const input = record.inputTokens;
  const output = record.outputTokens;
  if (typeof input !== "number" && typeof output !== "number") return undefined;
  return num(input) + num(output);
}

export function claudeTurnTokens(threadId: string, modelUsage: unknown, freshSession: boolean): number | undefined {
  const cumulative = sumClaudeModelUsage(modelUsage);
  if (cumulative === undefined) return undefined;
  return diffAgainstSnapshot(`claude:${threadId}`, cumulative, freshSession);
}

export function codexTurnTokens(threadId: string, usage: unknown, freshSession: boolean): number | undefined {
  const cumulative = sumCodexUsage(usage);
  if (cumulative === undefined) return undefined;
  return diffAgainstSnapshot(`codex:${threadId}`, cumulative, freshSession);
}

export function turnCostUsd(key: string, cumulative: number, fresh: boolean) {
  return diffAgainstSnapshot("cost:" + key, cumulative, fresh);
}
