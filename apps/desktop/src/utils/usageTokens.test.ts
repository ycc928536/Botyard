import { beforeEach, describe, expect, it } from "vitest";
import { agyTurnTokens, claudeTurnTokens, codexTurnTokens, sumClaudeModelUsage, sumCodexUsage } from "./usageTokens";

beforeEach(() => {
  localStorage.clear();
});

describe("sumClaudeModelUsage", () => {
  it("sums every model's token fields", () => {
    expect(sumClaudeModelUsage({
      "claude-opus": { inputTokens: 10, outputTokens: 5, cacheReadInputTokens: 2, cacheCreationInputTokens: 3 },
      "claude-haiku": { inputTokens: 1, outputTokens: 1 }
    })).toBe(22);
  });
  it("is undefined when there is nothing usable", () => {
    expect(sumClaudeModelUsage(undefined)).toBeUndefined();
    expect(sumClaudeModelUsage({})).toBeUndefined();
    expect(sumClaudeModelUsage("nope")).toBeUndefined();
  });
});

describe("sumCodexUsage", () => {
  it("sums input and output tokens", () => {
    expect(sumCodexUsage({ input_tokens: 10, output_tokens: 5 })).toBe(15);
  });
  it("is undefined without numeric fields", () => {
    expect(sumCodexUsage({})).toBeUndefined();
    expect(sumCodexUsage(undefined)).toBeUndefined();
  });
});

describe("agyTurnTokens", () => {
  it("sums inputTokens and outputTokens directly, with no diffing", () => {
    expect(agyTurnTokens({ inputTokens: 100, outputTokens: 40 })).toBe(140);
  });
  it("is undefined without numeric fields", () => {
    expect(agyTurnTokens({})).toBeUndefined();
  });
});

describe("claudeTurnTokens", () => {
  it("reports the full total as this turn's tokens for a brand-new session", () => {
    const modelUsage = { "claude-opus": { inputTokens: 100, outputTokens: 50 } };
    expect(claudeTurnTokens("thread-1", modelUsage, true)).toBe(150);
  });

  it("diffs against the last snapshot for a continuing session", () => {
    const first = { "claude-opus": { inputTokens: 100, outputTokens: 50 } };
    expect(claudeTurnTokens("thread-2", first, true)).toBe(150);
    const second = { "claude-opus": { inputTokens: 180, outputTokens: 90 } };
    expect(claudeTurnTokens("thread-2", second, false)).toBe(120);
  });

  it("is unknown, not zero or the full cumulative total, on a resumed session with no local baseline", () => {
    const modelUsage = { "claude-opus": { inputTokens: 5000, outputTokens: 2000 } };
    expect(claudeTurnTokens("thread-resumed", modelUsage, false)).toBeUndefined();
    // The cumulative total is still recorded, so the next turn in this app session can diff against it.
    const next = { "claude-opus": { inputTokens: 5100, outputTokens: 2050 } };
    expect(claudeTurnTokens("thread-resumed", next, false)).toBe(150);
  });

  it("is unknown rather than negative when the cumulative total drops (e.g. a /clear)", () => {
    const first = { "claude-opus": { inputTokens: 500, outputTokens: 200 } };
    expect(claudeTurnTokens("thread-3", first, true)).toBe(700);
    const resetLower = { "claude-opus": { inputTokens: 10, outputTokens: 5 } };
    expect(claudeTurnTokens("thread-3", resetLower, false)).toBeUndefined();
  });

  it("keeps separate snapshots per thread", () => {
    const usage = { "claude-opus": { inputTokens: 100, outputTokens: 0 } };
    expect(claudeTurnTokens("thread-a", usage, true)).toBe(100);
    expect(claudeTurnTokens("thread-b", usage, true)).toBe(100);
  });

  it("never diffs a fresh session against an earlier session's leftover snapshot under the same key", () => {
    // Three independent fresh sessions in a row under the same key (e.g. a chat-only thread,
    // whose requests never carry a session id, so every turn is its own brand-new session).
    expect(claudeTurnTokens("thread-fresh-each-time", { "m": { inputTokens: 1000, outputTokens: 0 } }, true)).toBe(1000);
    expect(claudeTurnTokens("thread-fresh-each-time", { "m": { inputTokens: 1200, outputTokens: 0 } }, true)).toBe(1200);
    expect(claudeTurnTokens("thread-fresh-each-time", { "m": { inputTokens: 900, outputTokens: 0 } }, true)).toBe(900);
  });
});

describe("codexTurnTokens", () => {
  it("diffs a resumed thread's cumulative usage the same way Claude's modelUsage is diffed", () => {
    const first = { input_tokens: 1000, output_tokens: 500 };
    expect(codexTurnTokens("codex-thread", first, false)).toBeUndefined();
    const second = { input_tokens: 1100, output_tokens: 540 };
    expect(codexTurnTokens("codex-thread", second, false)).toBe(140);
  });
});
