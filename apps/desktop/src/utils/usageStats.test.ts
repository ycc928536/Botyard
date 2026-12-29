import { describe, expect, it } from "vitest";
import { summarizeUsage, type UsageRecord } from "./usageStats";
import { defaultWorkspaceState } from "../constants";
import type { TaskRun, WorkspaceState } from "../types/app";

function withTask(threadId: string, task: Partial<TaskRun> & Pick<TaskRun, "id">, run?: WorkspaceState["runStateByThread"][string]): WorkspaceState {
  return {
    ...defaultWorkspaceState,
    runStateByThread: run ? { [threadId]: run } : defaultWorkspaceState.runStateByThread,
    taskRunsById: {
      [task.id]: {
        threadId,
        prompt: "",
        status: "complete",
        createdAt: 0,
        startedAt: 0,
        completedAt: 0,
        ...task
      } as TaskRun
    }
  };
}

describe("usageStats", () => {
  it("aggregates total runs, success rate, tokens, and model/project rankings", () => {
    const now = new Date(2026, 5, 10, 12, 0, 0).getTime();
    const records: UsageRecord[] = [
      { id: "r1", timestamp: now - 1000, threadId: "t1", projectName: "Botyard", engine: "Claude SDK", model: "claude-opus", durationMs: 12_000, tokens: 20_000, tokensBasis: "turn", tools: 4, files: 2, failed: false },
      { id: "r2", timestamp: now - 2000, threadId: "t1", projectName: "Botyard", engine: "Codex", model: "gpt-5-codex", durationMs: 8_000, tokens: 10_000, tokensBasis: "turn", tools: 2, files: 1, failed: true }
    ];
    const summary = summarizeUsage(records, defaultWorkspaceState, 7, now);
    expect(summary.totalRuns).toBe(2);
    expect(summary.successRate).toBe(50);
    expect(summary.totalTokens).toBe(30_000);
    expect(summary.tokensKnown).toBe(true);
    expect(summary.hasLegacyTokenRecords).toBe(false);
    expect(summary.totalDurationMs).toBe(20_000);
    expect(summary.byDay).toHaveLength(7);
    expect(summary.byProject[0]?.name).toBe("Botyard");
    expect(summary.byModel).toHaveLength(2);
  });

  it("excludes legacy (pre-turn-tracking) records from the token total, but still counts their runs", () => {
    const now = new Date(2026, 5, 10, 12, 0, 0).getTime();
    const records: UsageRecord[] = [
      // Legacy record: no tokensBasis, its `tokens` is really context occupancy, not consumption.
      { id: "legacy", timestamp: now - 1000, threadId: "t1", projectName: "Botyard", engine: "Claude SDK", model: "claude-opus", durationMs: 1000, tokens: 90_000, tools: 1, files: 0, failed: false },
      { id: "new", timestamp: now - 500, threadId: "t1", projectName: "Botyard", engine: "Claude SDK", model: "claude-opus", durationMs: 1000, tokens: 300, tokensBasis: "turn", tools: 1, files: 0, failed: false }
    ];
    const summary = summarizeUsage(records, defaultWorkspaceState, 7, now);
    expect(summary.totalRuns).toBe(2);
    expect(summary.totalTokens).toBe(300);
    expect(summary.hasLegacyTokenRecords).toBe(true);
  });

  it("reports tokensKnown as false, not a real zero, when no in-range record has a measurable token count", () => {
    const now = new Date(2026, 5, 10, 12, 0, 0).getTime();
    const records: UsageRecord[] = [
      { id: "unknown", timestamp: now - 1000, threadId: "t1", projectName: "Botyard", engine: "Codex", model: "gpt-5-codex", durationMs: 1000, tokensBasis: "turn", tools: 1, files: 0, failed: false }
    ];
    const summary = summarizeUsage(records, defaultWorkspaceState, 7, now);
    expect(summary.totalRuns).toBe(1);
    expect(summary.totalTokens).toBe(0);
    expect(summary.tokensKnown).toBe(false);
  });

  it("treats a historical task's lastRun.tokens as unknown when it predates turn-consumption tracking, instead of trusting it as real", () => {
    const now = new Date(2026, 5, 10, 12, 0, 0).getTime();
    // No tokensBasis on lastRun: this value was saved by old, pre-turn-tracking code and is
    // context occupancy, not this run's actual consumption.
    const state = withTask("t1", { id: "task-legacy", completedAt: now - 1000, startedAt: now - 2000, createdAt: now - 2000 }, {
      transcript: [], events: [], changedFiles: [], approval: "pending", expandedFiles: false, status: "idle",
      lastRun: { durationMs: 1000, tools: 1, files: 0, failed: false, tokens: 90_000 }
    });
    const summary = summarizeUsage([], state, 7, now);
    expect(summary.totalRuns).toBe(1);
    expect(summary.totalTokens).toBe(0);
    expect(summary.tokensKnown).toBe(false);
    expect(summary.hasLegacyTokenRecords).toBe(true);
  });

  it("does not re-count the thread's current lastRun.tokens for every earlier, still-uncounted historical task on the same thread", () => {
    const now = new Date(2026, 5, 10, 12, 0, 0).getTime();
    const run: WorkspaceState["runStateByThread"][string] = {
      transcript: [], events: [], changedFiles: [], approval: "pending", expandedFiles: false, status: "idle",
      lastRun: { durationMs: 1000, tools: 1, files: 0, failed: false, tokens: 500, tokensBasis: "turn" } as NonNullable<WorkspaceState["runStateByThread"][string]["lastRun"]>
    };
    const state: WorkspaceState = {
      ...defaultWorkspaceState,
      runStateByThread: { t1: run },
      taskRunsById: {
        older: { id: "older", threadId: "t1", prompt: "", status: "complete", createdAt: now - 2000, startedAt: now - 2000, completedAt: now - 2000 },
        newer: { id: "newer", threadId: "t1", prompt: "", status: "complete", createdAt: now - 1000, startedAt: now - 1000, completedAt: now - 1000 }
      }
    };
    const summary = summarizeUsage([], state, 7, now);
    expect(summary.totalRuns).toBe(2);
    // Only the most recent task on the thread may claim the thread's single current lastRun
    // snapshot; the older one must not also claim the same 500 tokens.
    expect(summary.totalTokens).toBe(500);
  });

  it("marks a day/model/project breakdown row as partially known (not unknown) when some, but not all, contributing records have a measurable count", () => {
    const now = new Date(2026, 5, 10, 12, 0, 0).getTime();
    const records: UsageRecord[] = [
      { id: "known", timestamp: now - 1000, threadId: "t1", projectName: "Botyard", engine: "Claude SDK", model: "claude-opus", durationMs: 1000, tokens: 300, tokensBasis: "turn", tools: 1, files: 0, failed: false },
      { id: "unknown", timestamp: now - 500, threadId: "t2", projectName: "Botyard", engine: "Claude SDK", model: "claude-opus", durationMs: 1000, tokensBasis: "turn", tools: 1, files: 0, failed: false }
    ];
    const summary = summarizeUsage(records, defaultWorkspaceState, 7, now);
    // The known record's 300 tokens must still surface — "unknown" would hide it entirely, when
    // what's actually true is "at least 300".
    expect(summary.byModel[0]).toMatchObject({ tokens: 300, tokensKnown: true, tokensComplete: false });
    expect(summary.byProject[0]).toMatchObject({ tokens: 300, tokensKnown: true, tokensComplete: false });
    const day = summary.byDay.find(bucket => bucket.runs > 0);
    expect(day).toMatchObject({ tokens: 300, tokensKnown: true, tokensComplete: false });
  });

  it("marks a day/model/project breakdown row as fully unknown only when every contributing record has no measurable count", () => {
    const now = new Date(2026, 5, 10, 12, 0, 0).getTime();
    const records: UsageRecord[] = [
      { id: "unknown", timestamp: now - 1000, threadId: "t1", projectName: "Botyard", engine: "Claude SDK", model: "claude-opus", durationMs: 1000, tokensBasis: "turn", tools: 1, files: 0, failed: false }
    ];
    const summary = summarizeUsage(records, defaultWorkspaceState, 7, now);
    expect(summary.byModel[0]).toMatchObject({ tokensKnown: false, tokensComplete: false });
    expect(summary.byProject[0]).toMatchObject({ tokensKnown: false, tokensComplete: false });
    const day = summary.byDay.find(bucket => bucket.runs > 0);
    expect(day).toMatchObject({ tokensKnown: false, tokensComplete: false });
  });

  it("marks a breakdown row as complete when every record contributing to it has a measurable token count", () => {
    const now = new Date(2026, 5, 10, 12, 0, 0).getTime();
    const records: UsageRecord[] = [
      { id: "a", timestamp: now - 1000, threadId: "t1", projectName: "Botyard", engine: "Claude SDK", model: "claude-opus", durationMs: 1000, tokens: 300, tokensBasis: "turn", tools: 1, files: 0, failed: false }
    ];
    const summary = summarizeUsage(records, defaultWorkspaceState, 7, now);
    expect(summary.byModel[0]).toMatchObject({ tokensKnown: true, tokensComplete: true });
    expect(summary.byProject[0]).toMatchObject({ tokensKnown: true, tokensComplete: true });
  });

  it("marks the overall total as incomplete, not fully known, when some but not all in-range turn-tracked records have unmeasurable tokens", () => {
    const now = new Date(2026, 5, 10, 12, 0, 0).getTime();
    const records: UsageRecord[] = [
      { id: "known", timestamp: now - 1000, threadId: "t1", projectName: "Botyard", engine: "Claude SDK", model: "claude-opus", durationMs: 1000, tokens: 100, tokensBasis: "turn", tools: 1, files: 0, failed: false },
      // Turn-tracked, but this particular run's usage just wasn't measurable (distinct from a
      // legacy, pre-turn-tracking record, which hasLegacyTokenRecords already covers).
      { id: "unmeasured", timestamp: now - 500, threadId: "t2", projectName: "Botyard", engine: "Claude SDK", model: "claude-opus", durationMs: 1000, tokensBasis: "turn", tools: 1, files: 0, failed: false }
    ];
    const summary = summarizeUsage(records, defaultWorkspaceState, 7, now);
    expect(summary.totalTokens).toBe(100);
    expect(summary.tokensKnown).toBe(true);
    expect(summary.hasLegacyTokenRecords).toBe(false);
    expect(summary.totalIncomplete).toBe(true);
  });

  it("does not mark the overall total as incomplete when every in-range turn-tracked record has a measurable token count", () => {
    const now = new Date(2026, 5, 10, 12, 0, 0).getTime();
    const records: UsageRecord[] = [
      { id: "a", timestamp: now - 1000, threadId: "t1", projectName: "Botyard", engine: "Claude SDK", model: "claude-opus", durationMs: 1000, tokens: 100, tokensBasis: "turn", tools: 1, files: 0, failed: false }
    ];
    const summary = summarizeUsage(records, defaultWorkspaceState, 7, now);
    expect(summary.totalIncomplete).toBe(false);
  });
});
