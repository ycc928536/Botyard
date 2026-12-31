import { describe, expect, it } from "vitest";
import type { RunState } from "../types/app";
import { backgroundTasksFor, subagentsFor } from "./activity";

function baseRun(overrides: Partial<RunState> = {}): RunState {
  return {
    status: "complete",
    transcript: [],
    events: [],
    changedFiles: [],
    approval: "pending",
    expandedFiles: false,
    ...overrides
  };
}

describe("overview activity selectors", () => {
  it("extracts SDK subagents, team steps, and peer project agents", () => {
    const state = baseRun({
      status: "running",
      transcript: [
        { id: "u1", tone: "user", text: "检查代码" },
        {
          id: "m1",
          tone: "tool",
          text: "",
          tool: {
            id: "call-1",
            name: "Agent",
            target: JSON.stringify({ role: "Sidecar & Rust Backend Auditor", subagent_type: "research" }),
            status: "done",
            output: "发现 3 处可优化点"
          }
        }
      ]
    });

    const list = subagentsFor(state, undefined, [
      { id: "thread-2", label: "A2", title: "前端审查", live: true, files: ["App.tsx"] }
    ]);

    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({
      title: "Sidecar & Rust Backend Auditor",
      subtitle: "research",
      phase: "done",
      kind: "tool",
      messageIndex: 1
    });
    expect(list[1]).toMatchObject({
      title: "A2 · 前端审查",
      phase: "running",
      threadId: "thread-2",
      kind: "peer"
    });
  });

  it("extracts shell commands and background tasks newest-first without duplicates", () => {
    const state = baseRun({
      status: "complete",
      activity: [
        { id: ":background:bg-1", source: "bash-1", title: "Run cargo test", phase: "done", detail: "82 passed" }
      ],
      transcript: [
        { id: "u1", tone: "user", text: "跑测试" },
        {
          id: "t1",
          tone: "tool",
          text: "",
          tool: { id: "bash-1", name: "Bash", target: "cargo test", status: "done", output: "82 passed" }
        },
        {
          id: "t2",
          tone: "tool",
          text: "",
          tool: { id: "bash-2", name: "Bash", target: "pnpm test", status: "error", output: "1 failed" }
        },
        {
          id: "t3",
          tone: "tool",
          text: "",
          tool: { id: "bash-3", name: "Bash", target: "sleep 10", status: "running" }
        }
      ]
    });

    const tasks = backgroundTasksFor(state);
    expect(tasks.map(t => [t.title, t.phase])).toEqual([
      ["sleep 10", "stopped"],
      ["pnpm test", "error"],
      ["Run cargo test", "done"]
    ]);
  });
});
