# Claude Code Desktop Client Design

Date: 2026-07-05

## Summary

Build a Codex-like desktop client whose agent runtime is backed by the Claude Agent SDK TypeScript package. The MVP focuses on two product loops:

1. A multi-thread workspace for projects, threads, running tasks, and resumable history.
2. A visible execution surface for streaming assistant output, tool calls, terminal logs, diffs, and Codex-style permission approvals.

The app will use Tauri for the desktop shell, React for the UI, and a Node TypeScript sidecar for the Claude Agent SDK integration. Implementation must use subagent-driven development: the main agent defines shared protocol contracts first, then dispatches subagents to implement independent modules in parallel.

## Goals

- Provide a desktop GUI similar in workflow to Codex: project selection, thread list, chat transcript, task status, tool log, diff panel, and permission prompts.
- Use the Claude Agent SDK TypeScript integration as the primary agent runtime.
- Keep a Claude CLI stream-json runtime as a fallback and debugging adapter, not as the default path.
- Normalize SDK and CLI events into app-owned protocol events before exposing them to UI or storage.
- Persist threads, runs, event logs, approval decisions, workspace metadata, and diff snapshots locally.
- Use a Codex-style permission model that is smooth for normal workspace work and explicit for risky actions.
- Structure the implementation so multiple subagents can work in parallel with low conflict.

## Non-Goals

- Team collaboration, cloud sync, remote sandboxes, hosted agents, or multi-user permissions.
- A plugin marketplace.
- Full worktree orchestration beyond selecting and tracking a workspace path.
- Reimplementing Claude Code with the raw Messages API.
- A native Swift app or Electron app for the first version.
- Product-level multi-agent orchestration inside the desktop client. "Multi-agent" in this project means using subagents during implementation.

## Architecture

The runtime architecture is:

```text
React Webview
  -> Tauri commands and events
  -> Rust app shell
  -> Node TypeScript sidecar
  -> Claude Agent SDK TypeScript
```

Primary modules:

```text
apps/desktop
  React UI for the Codex-like workspace shell.

src-tauri
  Native windowing, app lifecycle, secure command bridge, filesystem allowlist,
  and Node sidecar lifecycle.

apps/agent-sidecar
  Claude Agent SDK TypeScript adapter, Claude CLI fallback adapter, runtime
  event normalization, cancellation, and permission request forwarding.

packages/protocol
  Shared event types, IPC contract, session types, workspace types, error
  types, and permission request types.

packages/storage
  Local SQLite schema and repositories for projects, threads, runs, events,
  approvals, workspace snapshots, diff snapshots, and settings.

packages/permissions
  Codex-style permission policy for shell, filesystem, network, git, and secret
  access.

packages/diff
  Git and workspace diff snapshots, changed file summaries, and hunk metadata.
```

Responsibilities:

- React never calls the filesystem, shell, Claude SDK, or Claude CLI directly.
- Tauri owns the desktop shell boundary: windows, native menus, sidecar startup, sidecar shutdown, and a narrow command bridge.
- The Node sidecar owns agent integration and converts SDK or CLI outputs into stable application events.
- `packages/protocol` is the first contract to implement and should remain the coordination point for all subagents.
- The app should be resilient to SDK event shape changes because UI and storage consume only app-owned events.

## User Interface

The MVP UI is a three-column workbench:

```text
Left sidebar
  Projects, threads, run status, and quick filters.

Center pane
  Chat transcript, streaming assistant output, tool call cards, inline
  permission prompts, and run completion summaries.

Right panel
  Tabs for Diff, Terminal log, Files, and Run details.
```

Interaction expectations:

- Users can select a workspace and create a thread.
- A thread shows prior transcript and the last known run state.
- Assistant text streams into the center pane.
- Tool calls appear as structured cards with status, inputs, output excerpts, and timing.
- The right panel defaults to Diff when files change.
- The right panel can automatically switch to Terminal log while commands run, while still allowing users to switch back manually.
- Permission prompts are shown inline in the active run, not as disconnected system dialogs.
- Stop/cancel is always visible during a run.

## Core Data Flow

Main task flow:

```text
1. User selects workspace.
2. User creates or opens a thread.
3. User sends a task prompt.
4. React invokes a Tauri command to start a run.
5. Tauri starts or reuses the Node sidecar.
6. Sidecar starts ClaudeAgentSdkRuntime.
7. Claude Agent SDK streaming messages are normalized into AppAgentEvent.
8. Events are streamed to the UI and appended to local storage.
9. Risky operations produce permission.requested events and pause continuation.
10. User approval or denial is sent back to the sidecar.
11. Run continues, completes, fails, or is cancelled.
12. Final transcript, event log, approval decisions, and diff snapshot are saved.
```

The event log is the source of truth. UI state should be reconstructable from stored events plus the current thread, run, and workspace records.

## Protocol Events

`packages/protocol` should define a stable app event model before runtime and UI implementation begins.

Initial event shape:

```ts
export type AppAgentEvent =
  | { type: "run.started"; runId: string; threadId: string; workspaceId: string }
  | { type: "assistant.delta"; runId: string; text: string }
  | { type: "assistant.message"; runId: string; messageId: string; text: string }
  | { type: "tool.started"; runId: string; toolCall: ToolCall }
  | { type: "tool.output"; runId: string; toolCallId: string; chunk: string }
  | { type: "tool.completed"; runId: string; toolCallId: string; result: ToolResult }
  | { type: "permission.requested"; runId: string; request: PermissionRequest }
  | { type: "permission.resolved"; runId: string; decision: PermissionDecision }
  | { type: "diff.updated"; runId: string; files: DiffFileSummary[] }
  | { type: "run.completed"; runId: string; result: RunResult }
  | { type: "run.cancelled"; runId: string; reason?: string }
  | { type: "run.failed"; runId: string; error: AppError };
```

Runtime contract:

```ts
export interface AgentRuntime {
  startRun(input: StartRunInput): AsyncIterable<AppAgentEvent>;
  continueRun(input: ContinueRunInput): AsyncIterable<AppAgentEvent>;
  cancelRun(runId: string): Promise<void>;
  resolvePermission(decision: PermissionDecision): Promise<void>;
}
```

Implementations:

- `ClaudeAgentSdkRuntime`: default runtime using the Claude Agent SDK TypeScript package.
- `ClaudeCliRuntime`: fallback/debug runtime using the Claude CLI stream-json interface.
- `FakeAgentRuntime`: deterministic test runtime for UI and integration tests.

## Permission Strategy

The MVP uses Codex-style permission mode.

Allowed by default:

- Reading files inside the selected workspace.
- Listing directories inside the selected workspace.
- Reading git status, diff, and log.
- Generating diff snapshots.
- Writing normal files inside the selected workspace when the agent runtime reports a safe edit operation.

Requires approval:

- Running shell commands.
- Installing dependencies.
- Network access.
- Writing outside the selected workspace.
- Deleting files or directories.
- Modifying git history.
- Committing, pushing, or switching branches.
- Reading sensitive paths or environment variables.

Permission request shape:

```ts
export type PermissionRequest = {
  id: string;
  runId: string;
  risk: "low" | "medium" | "high";
  action: "shell" | "filesystem" | "network" | "git" | "secret";
  summary: string;
  command?: string;
  paths?: string[];
  allowOnce: boolean;
  allowForThread: boolean;
};
```

Decisions must be persisted:

```ts
export type PermissionDecision = {
  requestId: string;
  runId: string;
  decision: "allow_once" | "allow_for_thread" | "deny";
  decidedAt: string;
};
```

## Storage Model

Use SQLite for local state.

Tables:

```text
projects
  id, name, workspace_path, created_at, updated_at, last_opened_at

threads
  id, project_id, title, status, created_at, updated_at

runs
  id, thread_id, status, runtime, started_at, completed_at, error_json

events
  id, run_id, sequence, event_type, payload_json, created_at

approval_decisions
  id, request_id, run_id, thread_id, decision, payload_json, created_at

workspace_snapshots
  id, project_id, run_id, git_branch, git_head, dirty_state_json, created_at

diff_snapshots
  id, run_id, summary_json, patch_json, created_at

settings
  key, value_json, updated_at
```

Thread resume behavior:

- Load thread metadata and prior events.
- Reconstruct transcript from event history.
- Load the most recent run state.
- Load the latest diff snapshot for the thread.
- If a run was interrupted, show it as interrupted and allow a new run to continue the conversation if the runtime supports it.

## Error Handling

Expected errors:

- Claude SDK unavailable, misconfigured, or not authenticated.
- Claude CLI fallback unavailable.
- Sidecar startup failure.
- Sidecar disconnect.
- Workspace path missing or inaccessible.
- Permission denial.
- Runtime cancellation.
- Storage migration failure.

Handling rules:

- Convert all runtime and sidecar failures into `run.failed` events with structured `AppError`.
- Persist failure events before surfacing them in UI when storage is available.
- Keep the thread readable after failure.
- Allow retry from the same thread with the same workspace.
- Treat sidecar disconnect as recoverable unless the active run cannot be resumed.

## Testing Strategy

Minimum test coverage for the first implementation:

- Protocol type and serialization tests.
- Fake runtime streaming tests.
- Claude SDK adapter tests with mocked SDK events.
- Claude CLI adapter tests with recorded stream-json fixtures.
- Permission policy unit tests.
- Storage migration and event replay tests.
- Tauri command contract tests.
- React component tests for thread list, chat stream, tool cards, diff panel, and approval UI.
- One smoke E2E flow: create thread, stream fake run, request approval, approve command, show diff, complete run.

## Subagent-Driven Implementation Requirement

Implementation must use multiple subagents after the shared protocol contract is defined.

Main agent responsibilities:

- Own the architecture.
- Create or approve `packages/protocol`.
- Dispatch subagents with narrow file ownership.
- Integrate subagent work.
- Resolve contract drift.
- Run verification.

Subagent assignments:

```text
UI agent
  Owns apps/desktop.
  Builds React layout, thread list, chat stream, tool cards, approval UI,
  and right-side diff/log panels against FakeAgentRuntime data.

Runtime agent
  Owns apps/agent-sidecar runtime modules.
  Implements ClaudeAgentSdkRuntime, ClaudeCliRuntime, FakeAgentRuntime,
  cancellation, and event normalization.

Bridge agent
  Owns src-tauri command bridge and sidecar lifecycle.
  Defines process startup, shutdown, health checks, and event transport.

Storage agent
  Owns packages/storage.
  Implements SQLite schema, migrations, repositories, and event replay.

Permission and diff agent
  Owns packages/permissions and packages/diff.
  Implements risk classification, approval decisions, git diff summaries,
  and snapshot creation.
```

Conflict avoidance:

- Subagents must not modify `packages/protocol` after the main agent freezes the initial contract unless they request a contract change.
- Each subagent owns a small set of paths.
- Integration happens through protocol types and tests.
- Main agent performs final wiring and verification.

## Initial Milestones

1. Scaffold monorepo, Tauri app, React UI, Node sidecar, and shared packages.
2. Implement `packages/protocol` and `FakeAgentRuntime`.
3. Dispatch subagents for UI, runtime, bridge, storage, permissions, and diff.
4. Integrate fake end-to-end run flow.
5. Add Claude Agent SDK runtime.
6. Add Claude CLI fallback.
7. Add persistence and resume.
8. Harden permission flow.
9. Run smoke E2E and package a local dev build.

## Open Implementation Notes

- The exact Claude Agent SDK TypeScript package version must be checked during implementation before installing dependencies.
- SDK-specific event names must be mapped only inside `ClaudeAgentSdkRuntime`.
- If a Claude SDK feature is missing but the CLI supports it, the CLI fallback can be used for that specific behavior behind the `AgentRuntime` interface.
- Sidecar transport can start as local stdio JSON lines or local WebSocket. The implementation plan should choose one after scaffold constraints are known.
