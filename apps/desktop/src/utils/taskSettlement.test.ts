import { expect, it } from "vitest";
import type { RunState, TaskRun, WorkspaceState } from "../types/app";
import { settleTaskRun } from "./taskSettlement";

const emptyRunState: RunState = {
  transcript: [], events: [], changedFiles: [], approval: "pending",
  expandedFiles: false, status: "idle"
};

function workspace(taskStatus: TaskRun["status"], runStatus: RunState["status"], error?: string): WorkspaceState {
  return {
    activeThreadId: "thread-1",
    projects: [],
    taskRunsById: {
      "run-1": { id: "run-1", threadId: "thread-1", prompt: "任务", status: taskStatus, createdAt: 1000 }
    },
    runStateByThread: {
      "thread-1": { ...emptyRunState, status: runStatus, ...(error ? { error } : {}) }
    }
  } as WorkspaceState;
}

const options = (outcome: Parameters<typeof settleTaskRun>[1]["outcome"]) =>
  ({ taskRunId: "run-1", threadId: "thread-1", outcome, emptyRunState });

it("marks a finished run complete", () => {
  const next = settleTaskRun(workspace("running", "running"), options({ type: "complete" }));
  expect(next.taskRunsById["run-1"].status).toBe("complete");
  expect(next.taskRunsById["run-1"].completedAt).toBeGreaterThan(0);
  expect(next.runStateByThread["thread-1"].status).toBe("complete");
});

it("records the run error on both the task and the transcript", () => {
  const next = settleTaskRun(workspace("running", "running"), options({ type: "error", message: "连接失败" }));
  expect(next.taskRunsById["run-1"]).toMatchObject({ status: "error", error: "连接失败" });
  expect(next.runStateByThread["thread-1"].transcript.at(-1)).toMatchObject({ text: "连接失败", tone: "error" });
});

it("settles a cancelled run instead of leaving it running", () => {
  const next = settleTaskRun(workspace("running", "running"), options({ type: "cancelled" }));
  expect(next.taskRunsById["run-1"].status).toBe("cancelled");
  expect(next.taskRunsById["run-1"].completedAt).toBeGreaterThan(0);
  expect(next.runStateByThread["thread-1"].status).toBe("cancelled");
});

it("carries an error recorded on the run state onto a completing task", () => {
  const next = settleTaskRun(workspace("running", "error", "工具被拒绝"), options({ type: "complete" }));
  expect(next.taskRunsById["run-1"]).toMatchObject({ status: "error", error: "工具被拒绝" });
});

it("treats an unfinished run status as an error rather than reviving the queue", () => {
  const next = settleTaskRun(workspace("running", "queued"), options({ type: "complete" }));
  expect(next.taskRunsById["run-1"].status).toBe("error");
});

it("leaves a task that is no longer running untouched", () => {
  const before = workspace("cancelled", "cancelled");
  const next = settleTaskRun(before, options({ type: "complete" }));
  expect(next.taskRunsById).toBe(before.taskRunsById);
});

it("returns the state unchanged when the task id is unknown", () => {
  const before = workspace("running", "running");
  const next = settleTaskRun(before, { ...options({ type: "complete" }), taskRunId: "missing" });
  expect(next.taskRunsById).toBe(before.taskRunsById);
});

it("expires an unresolved approval when a run is cancelled", () => {
  const before = workspace("running", "running");
  before.runStateByThread["thread-1"] = {
    ...before.runStateByThread["thread-1"],
    pendingApprovalId: "a1",
    transcript: [{ id: "m1", text: "pnpm test", tone: "subtle", approval: { id: "a1", toolName: "Bash", summary: "pnpm test", decision: "pending" } }]
  };
  const next = settleTaskRun(before, options({ type: "cancelled" }));
  expect(next.runStateByThread["thread-1"].pendingApprovalId).toBeUndefined();
  expect(next.runStateByThread["thread-1"].transcript[0].approval?.decision).toBe("expired");
});

it("expires an unresolved approval when a run ends normally, so the composer never stays locked", () => {
  const before = workspace("running", "running");
  before.runStateByThread["thread-1"] = {
    ...before.runStateByThread["thread-1"],
    pendingApprovalId: "a1",
    transcript: [{ id: "m1", text: "pnpm test", tone: "subtle", approval: { id: "a1", toolName: "Bash", summary: "pnpm test", decision: "pending" } }]
  };
  const next = settleTaskRun(before, options({ type: "complete" }));
  expect(next.runStateByThread["thread-1"].pendingApprovalId).toBeUndefined();
  expect(next.runStateByThread["thread-1"].transcript[0].approval?.decision).toBe("expired");
});
