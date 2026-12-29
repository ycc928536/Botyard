import { describe, expect, it } from "vitest";
import type { AgentEvent } from "../services/agentClient";
import { liveSummary, type RunState } from "../types/app";
import { applyAgentEvent, expireApprovals, RECENT_EVENT_LIMIT, resolveApproval, TOOL_OUTPUT_LIMIT } from "./transcript";

function emptyRunState(): RunState {
  return {
    transcript: [],
    events: [],
    changedFiles: [],
    approval: "pending",
    expandedFiles: false,
    status: "running"
  };
}

describe("transcript event reducer", () => {
  it("does not repeat the streamed answer when the SDK echoes it", () => {
    let state = applyAgentEvent(emptyRunState(), { type: "text_delta", text: "hello " });
    state = applyAgentEvent(state, { type: "text_delta", text: "world" });
    const next = applyAgentEvent(state, { type: "result", subtype: "success", result: "hello world\n" });
    expect(next.transcript).toHaveLength(1);
    expect(next.transcript[0].text).toBe("hello world");
    expect(next.status).toBe("complete");
  });

  it("keeps a non-streamed result as a normal answer even when a prior turn used the same text", () => {
    const state = emptyRunState();
    state.transcript = [{ id: "a", text: "OK", tone: "normal" }, { id: "b", text: "OK", tone: "user" }];
    const next = applyAgentEvent(state, { type: "result", subtype: "success", result: "OK" });
    expect(next.transcript).toHaveLength(3);
    expect(next.transcript.at(-1)).toMatchObject({ text: "OK", tone: "normal" });
  });

  it("retains full conversation and error summary while bounding raw events", () => {
    let state = emptyRunState();
    state.events = [
      { type: "tool_start", name: "Edit", input: { file_path: "src/example.ts" } },
      { type: "approval_request" },
      { type: "result", subtype: "error_max_turns" }
    ];
    for (let i = 0; i < RECENT_EVENT_LIMIT + 5; i++) {
      state = applyAgentEvent(state, { type: "text_delta", text: "a" } as AgentEvent);
    }
    const failed = applyAgentEvent(state, { type: "error", message: "interrupted" } as AgentEvent);
    expect(failed.events).toHaveLength(RECENT_EVENT_LIMIT);
    expect(failed.transcript[0].text).toBe("a".repeat(RECENT_EVENT_LIMIT + 5));
    expect(failed.transcript.at(-1)?.text).toContain("Edit×1");
    expect(failed.transcript.at(-1)?.text).toContain("src/example.ts");
    expect(failed[liveSummary]?.stats).toEqual({ total: RECENT_EVENT_LIMIT + 9, approvals: 1, tools: 1, errors: 2 });
    expect(JSON.stringify(state)).not.toContain("src/example.ts");
  });

  it("treats malformed legacy result events as a completed run instead of crashing", () => {
    const next = applyAgentEvent(emptyRunState(), { type: "result" } as AgentEvent);

    expect(next.status).toBe("complete");
    expect(next.error).toBeUndefined();
    expect(next.transcript.at(-1)?.text).toBe("运行完成。");
  });

  it("keeps valid error result events in the error path", () => {
    const next = applyAgentEvent(emptyRunState(), {
      type: "result",
      subtype: "error_during_execution",
      result: "API Error: invalid key"
    } as AgentEvent);

    expect(next.status).toBe("error");
    expect(next.error).toBe("API Error: invalid key");
    expect(next.transcript.at(-1)?.tone).toBe("error");
    expect(next.transcript.at(-1)?.text).toBe("API Error: invalid key");
  });
});

describe("tool call pairing", () => {
  const run = (events: AgentEvent[]) => events.reduce(applyAgentEvent, emptyRunState());

  it("merges start, progress and result of one call into a single row", () => {
    const state = run([
      { type: "tool_start", toolUseId: "t1", name: "Bash", input: { command: "git status" } },
      { type: "tool_start", toolUseId: "t2", name: "Read", input: { file_path: "/repo/a.ts" } },
      { type: "tool_stop", toolUseId: "t1", content: "nothing to commit" }
    ]);
    expect(state.transcript).toHaveLength(2);
    expect(state.transcript[0].tool).toMatchObject({ id: "t1", name: "Bash", target: "git status", status: "done", output: "nothing to commit" });
    expect(state.transcript[1].tool).toMatchObject({ id: "t2", status: "running" });
    expect(state.transcript[0].text).toBe("Bash: git status");
  });

  it("marks failed calls and keeps streamed output when the result is empty", () => {
    const state = run([
      { type: "tool_start", toolUseId: "t1", name: "Bash", input: { command: "pnpm test" } },
      { type: "tool_delta", toolUseId: "t1", delta: "1 failed" },
      { type: "tool_stop", toolUseId: "t1", isError: true }
    ]);
    expect(state.transcript[0].tool).toMatchObject({ status: "error", output: "1 failed" });
  });

  it("counts edited lines from the tool input", () => {
    const state = run([{ type: "tool_start", toolUseId: "t1", name: "Edit", input: { file_path: "a.ts", old_string: "a\nb", new_string: "a\nb\nc" } }]);
    expect(state.transcript[0].tool).toMatchObject({ plus: 3, minus: 2, target: "a.ts" });
  });

  it("turns a result without a start into one finished action", () => {
    const state = run([{ type: "tool_stop", toolUseId: "c1", content: "Edit: src/a.ts、src/b.ts" }]);
    expect(state.transcript[0].tool).toMatchObject({ name: "Edit", target: "src/a.ts、src/b.ts", status: "done" });
  });

  it("settles calls still running when the run ends", () => {
    const done = run([
      { type: "tool_start", toolUseId: "t1", name: "Bash", input: { command: "sleep 1" } },
      { type: "result", subtype: "success", result: "ok" }
    ]);
    expect(done.transcript[0].tool?.status).toBe("done");
    const failed = run([
      { type: "tool_start", toolUseId: "t1", name: "Bash", input: { command: "sleep 1" } },
      { type: "error", message: "boom" }
    ]);
    expect(failed.transcript[0].tool?.status).toBe("error");
  });

  it("caps stored output", () => {
    const state = run([
      { type: "tool_start", toolUseId: "t1", name: "Read", input: { file_path: "big.txt" } },
      { type: "tool_stop", toolUseId: "t1", content: "x".repeat(TOOL_OUTPUT_LIMIT + 10) }
    ]);
    expect(state.transcript[0].tool?.output).toHaveLength(TOOL_OUTPUT_LIMIT);
    expect(state.transcript[0].tool?.outputTruncated).toBe(true);
  });

  it("ignores a duplicate start for the same call", () => {
    const start: AgentEvent = { type: "tool_start", toolUseId: "t1", name: "Read", input: { file_path: "a.ts" } };
    expect(run([start, start]).transcript).toHaveLength(1);
  });
});

describe("run summary", () => {
  it("records tools, changed files and duration for the finished run", () => {
    const state = emptyRunState();
    let next = applyAgentEvent(state, { type: "session_start", sessionId: "s" });
    expect(next.runStartedAt).toBeTypeOf("number");
    next = applyAgentEvent(next, { type: "tool_start", toolUseId: "t", name: "Bash", input: { command: "ls" } });
    next = applyAgentEvent(next, { type: "result", subtype: "success", result: "ok", durationMs: 4200, usage: { changedFiles: [{ path: "a.ts", plus: 1, minus: 0 }] } });
    expect(next.lastRun).toEqual(expect.objectContaining({ durationMs: 4200, tools: 1, files: 1, failed: false }));
    expect(next.lastRun?.finishedAt).toBeTypeOf("number");
    expect(next.runStartedAt).toBeUndefined();
  });

  it("marks a failed run", () => {
    const next = applyAgentEvent(applyAgentEvent(emptyRunState(), { type: "session_start", sessionId: "s" }), { type: "error", message: "boom" });
    expect(next.lastRun?.failed).toBe(true);
  });

  it("records tokens from the event's turnTokens, not from context occupancy", () => {
    const next = applyAgentEvent(emptyRunState(), {
      type: "result", subtype: "success", result: "ok",
      turnTokens: 1234,
      contextUsage: { totalTokens: 90000, maxTokens: 200000, model: "claude" }
    });
    expect(next.lastRun?.tokens).toBe(1234);
    // contextPct is still derived from context occupancy; that is a different, legitimate metric.
    expect(next.lastRun?.contextPct).toBe(45);
  });

  it("leaves tokens unknown (undefined) rather than falling back to context occupancy", () => {
    const next = applyAgentEvent(emptyRunState(), {
      type: "result", subtype: "success", result: "ok",
      contextUsage: { totalTokens: 90000, maxTokens: 200000, model: "claude" }
    });
    expect(next.lastRun?.tokens).toBeUndefined();
  });

  it("a silent synthetic result (a group run's aggregated usage) sets tokens but adds no transcript message", () => {
    const before = applyAgentEvent(emptyRunState(), { type: "session_start", sessionId: "s" });
    const next = applyAgentEvent(before, { type: "result", subtype: "success", turnTokens: 900, silent: true } as AgentEvent);
    expect(next.lastRun?.tokens).toBe(900);
    expect(next.transcript).toEqual(before.transcript);
    expect(next.status).toBe(before.status);
  });

  it("a later error in the same run preserves the tokens a silent result already reported, instead of discarding them", () => {
    const withUsage = applyAgentEvent(emptyRunState(), { type: "result", subtype: "success", turnTokens: 900, silent: true } as AgentEvent);
    const next = applyAgentEvent(withUsage, { type: "error", message: "boom" });
    expect(next.lastRun?.tokens).toBe(900);
    expect(next.lastRun?.failed).toBe(true);
  });
});

describe("approval requests", () => {
  const bashApproval = (approvalId: string): AgentEvent => ({
    type: "approval_request",
    approvalId,
    toolName: "Bash",
    input: { command: "pnpm test" }
  } as AgentEvent);

  it("records a pending approval with the raw input and carried-out details", () => {
    const next = applyAgentEvent(emptyRunState(), {
      type: "approval_request",
      approvalId: "a1",
      toolName: "Bash",
      input: { command: "pnpm test" },
      details: { description: "运行测试", decisionReason: "需要确认", blockedPath: "/repo" }
    } as AgentEvent);

    expect(next.transcript.at(-1)?.approval).toEqual({
      id: "a1",
      toolName: "Bash",
      summary: "pnpm test",
      decision: "pending"
    });
    expect(next.pendingApprovalInput).toEqual({ command: "pnpm test" });
    expect(next.pendingApprovalDetails).toEqual({
      description: "运行测试",
      decisionReason: "需要确认",
      blockedPath: "/repo"
    });
  });

  it("gives two identical requests separate records, not swallowed by de-dup, and queues the second", () => {
    let state = applyAgentEvent(emptyRunState(), bashApproval("a1"));
    state = applyAgentEvent(state, bashApproval("a2"));
    const approvalRecords = state.transcript.filter((item) => item.approval);
    expect(approvalRecords).toHaveLength(2);
    expect(state.pendingApprovalId).toBe("a1");
    expect(state.approvalQueue).toHaveLength(1);
    expect(state.approvalQueue?.[0]?.id).toBe("a2");

    const resolved = resolveApproval(state, "a1", "allowed");
    expect(resolved.pendingApprovalId).toBe("a2");
    expect(resolved.approvalQueue).toHaveLength(0);
    expect(resolved.transcript.find((item) => item.approval?.id === "a1")?.approval?.decision).toBe("allowed");
  });

  it("expires unresolved approvals when the run settles", () => {
    let state = applyAgentEvent(emptyRunState(), bashApproval("a1"));
    const next = applyAgentEvent(state, { type: "result", subtype: "success", result: "ok" } as AgentEvent);
    expect(next.transcript.find((item) => item.approval?.id === "a1")?.approval?.decision).toBe("expired");
    expect(next.pendingApprovalId).toBeUndefined();
    expect(next.approvalQueue).toBeUndefined();

    let errored = applyAgentEvent(emptyRunState(), bashApproval("a1"));
    errored = applyAgentEvent(errored, { type: "error", message: "boom" } as AgentEvent);
    expect(errored.transcript.find((item) => item.approval?.id === "a1")?.approval?.decision).toBe("expired");
  });

  it("expireApprovals clears the current and queued approvals as expired", () => {
    let state = applyAgentEvent(emptyRunState(), bashApproval("a1"));
    state = applyAgentEvent(state, bashApproval("a2"));
    const next = expireApprovals(state);
    expect(next.pendingApprovalId).toBeUndefined();
    expect(next.approvalQueue).toBeUndefined();
    expect(next.transcript.filter((item) => item.approval?.decision === "expired")).toHaveLength(2);
  });
});

it("labels sub-agent text and still recognises the streamed main answer", () => {
  let state: RunState = emptyRunState();
  state = applyAgentEvent(state, { type: "text_delta", text: "主回答" });
  state = applyAgentEvent(state, { type: "text_delta", text: "子过程", parentToolUseId: "t" });
  state = applyAgentEvent(state, { type: "result", subtype: "success", result: "主回答" });
  expect(state.transcript.map(row => [row.text, row.subagent])).toEqual([["主回答", undefined], ["子过程", true]]);
});

describe("skill loading warnings", () => {
  it("adds one faint line per distinct warning", () => {
    const warning = { type: "sdk_message", messageType: "skills_warning", payload: { message: "技能没有加载：没有权限" } } as const;
    let state = applyAgentEvent(emptyRunState(), warning);
    state = applyAgentEvent(state, warning);
    expect(state.transcript).toEqual([expect.objectContaining({ text: "技能没有加载：没有权限", tone: "subtle" })]);
  });
});

it("shows a Skill call by the skill's name", () => {
  const next = applyAgentEvent(emptyRunState(), { type: "tool_start", toolUseId: "s1", name: "Skill", input: { skill: "botyard:debugging" } });
  expect(next.transcript[0].tool?.target).toBe("botyard:debugging");
});

describe("context compaction notice", () => {
  const compaction = (payload: Record<string, string | number>): AgentEvent =>
    ({ type: "sdk_message", messageType: "compaction", payload });

  it("says in the conversation that older content was compacted", () => {
    const state = applyAgentEvent(emptyRunState(), compaction({ trigger: "auto", preTokens: 167000 }));
    expect(state.transcript).toHaveLength(1);
    expect(state.transcript[0]).toMatchObject({ tone: "subtle",
      text: "上下文快满了，较早的内容已自动压缩成摘要（压缩前约 167k token），细节可能不完整。" });
  });

  it("does not claim the context was full for a requested compaction", () => {
    const state = applyAgentEvent(emptyRunState(), compaction({ trigger: "manual" }));
    expect(state.transcript[0].text).toBe("较早的内容已压缩成摘要，细节可能不完整。");
  });
});
