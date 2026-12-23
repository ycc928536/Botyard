import type { RunState, TaskRun, WorkspaceState } from "../types/app";
import { touchThread } from "./threads";
import { applyAgentEvent, expireApprovals } from "./transcript";

/** How a run ended. `cancelled` is settled too, so no task is left reporting "running". */
export type RunOutcome =
  | { type: "complete" }
  | { type: "error"; message: string }
  | { type: "cancelled" };

type SettleOptions = {
  taskRunId: string;
  threadId: string;
  outcome: RunOutcome;
  emptyRunState: RunState;
};

function finalStatus(outcome: RunOutcome, runStatus: RunState["status"]): RunState["status"] {
  if (outcome.type === "cancelled") return "cancelled";
  if (outcome.type === "error") return "error";
  return runStatus === "running" ? "complete" : runStatus;
}

/**
 * Writes the terminal state of one run exactly once, for all three exit paths.
 * A task whose status is no longer "running" has already been settled (for example by an
 * explicit stop), so it is left alone and the identity of `taskRunsById` is preserved.
 */
export function settleTaskRun(state: WorkspaceState, options: SettleOptions): WorkspaceState {
  const { taskRunId, threadId, outcome, emptyRunState } = options;
  const previous = state.runStateByThread[threadId] ?? emptyRunState;
  const task: TaskRun | undefined = state.taskRunsById[taskRunId];
  const status = finalStatus(outcome, previous.status);
  // An unfinished status ("idle"/"queued") at a terminal point means the run never completed.
  const taskStatus: TaskRun["status"] = status === "idle" || status === "queued" ? "error" : status;
  const error = outcome.type === "error" ? outcome.message : previous.error;
  return {
    ...(task?.status === "running" ? touchThread(state, threadId) : state),
    taskRunsById: task?.status === "running" ? {
      ...state.taskRunsById,
      [taskRunId]: {
        ...task,
        status: taskStatus,
        ...(taskStatus==="complete" && !task.teamRecovery?.pending && {teamRecovery:undefined}),
        completedAt: Date.now(),
        ...(error ? { error } : {})
      }
    } : state.taskRunsById,
    runStateByThread: {
      ...state.runStateByThread,
      [threadId]: outcome.type === "error"
        ? expireApprovals(applyAgentEvent(previous, { type: "error", message: outcome.message }))
        : expireApprovals({ ...previous, status })
    }
  };
}
