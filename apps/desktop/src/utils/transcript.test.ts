import { describe, expect, it } from "vitest";
import type { AgentEvent } from "../services/agentClient";
import { liveSummary, type RunState } from "../types/app";
import { applyAgentEvent, RECENT_EVENT_LIMIT, TOOL_OUTPUT_LIMIT } from "./transcript";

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
    expect(next.lastRun).toEqual({ durationMs: 4200, tools: 1, files: 1, failed: false });
    expect(next.runStartedAt).toBeUndefined();
  });

  it("marks a failed run", () => {
    const next = applyAgentEvent(applyAgentEvent(emptyRunState(), { type: "session_start", sessionId: "s" }), { type: "error", message: "boom" });
    expect(next.lastRun?.failed).toBe(true);
  });
});
