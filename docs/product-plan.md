# AgentMatrix Product Plan

Date: 2026-07-05

## Product Positioning

This app is not a Codex clone. It borrows the useful desktop-agent workflow from Codex, but the product should be shaped around Claude Code and the Claude Agent SDK:

- A local desktop workbench for running coding agents against real workspaces.
- A visible control surface for model, endpoint, credentials, tools, permissions, and working directory.
- A task/run history system that makes agent work inspectable and resumable.
- A future multi-agent workflow where planning, implementation, and review can be separated.

The guiding rule is: no fake data and no hidden runtime assumptions. If a model, key, endpoint, workspace, or permission mode affects execution, the user must be able to see and change it.

## Claude Agent SDK Capability Baseline

The product should start from what the TypeScript Claude Agent SDK already supports, then expose those capabilities in layers. The local SDK typings for `@anthropic-ai/claude-agent-sdk` show these relevant `query()` options.

### Core Run Options

Use these in Phase 0:

- `cwd`: working directory for the session.
- `model`: model ID or model alias.
- `maxTurns`: maximum number of user/assistant turns.
- `permissionMode`: one of `default`, `acceptEdits`, `bypassPermissions`, `plan`, `dontAsk`, or `auto`.
- `allowedTools`: tools that can execute without prompting.
- `disallowedTools`: tools removed from the model context.
- `systemPrompt`: app-provided system prompt or behavior override.
- `resume`: session ID to resume.
- `includePartialMessages`: stream partial assistant messages.
- `env`: environment for the Claude Code subprocess.

The SDK says `env` replaces the subprocess environment entirely when provided, so the sidecar must spread `process.env` before adding app overrides. API settings should be passed through:

- `ANTHROPIC_API_KEY`
- `ANTHROPIC_BASE_URL`
- `CLAUDE_AGENT_SDK_CLIENT_APP`

### Model Configuration

The client must support model configuration as a first-class product area, not just a hardcoded dropdown.

Required model settings:

- Preset model selector for common Claude models.
- Custom model ID input for users who need a model not listed yet.
- Optional fallback model string using the SDK `fallbackModel` option.
- Per-agent model override for future multi-agent mode using SDK `AgentDefinition.model`.
- Runtime model switching later through the SDK query control method `setModel(model)`.

Initial behavior:

- If a custom model ID is set, it wins over the preset selector.
- If both preset and custom model are empty, omit `model` and let the SDK use its default.
- Store model settings as normal local settings later; they are not secrets.

### Advanced SDK Capabilities

Keep these out of Phase 0 unless required, but design the app so they can be added without replacing the runtime layer:

- `agents`: programmatic subagent definitions with description, prompt, tools, model, max turns, memory, effort, and permission mode.
- `agent`: choose a named agent as the main thread agent.
- `forwardSubagentText`: forward nested subagent text for UI rendering.
- `agentProgressSummaries`: periodic subagent progress summaries.
- `mcpServers`: Model Context Protocol server configuration.
- `hooks`: callbacks for tool use, permissions, session events, subagent start/stop, file changes, and more.
- `canUseTool`: custom permission handler.
- `tools`: base built-in tool set, including preset `claude_code`.
- `toolAliases`: redirect tool names to other tools or MCP tools.
- `additionalDirectories`: extra filesystem roots.
- `continue`, `resume`, `sessionId`, `resumeSessionAt`, and `forkSession`: session continuation controls.
- `persistSession`, `sessionStore`, and `settingSources`: session/settings persistence controls.
- `enableFileCheckpointing`: file checkpointing for rewind.
- `sandbox`: command execution sandbox settings.
- `thinking`, `effort`, `maxThinkingTokens`, `maxBudgetUsd`, and `taskBudget`: cost/reasoning controls.
- `plugins` and `skills`: Claude Code extension loading.
- `settings` and `managedSettings`: settings injection and policy controls.
- `promptSuggestions`: suggested next prompt events.

## Core Principles

1. **Real runtime first**
   - The product should call the Claude Agent SDK sidecar for actual runs.
   - Browser preview may show an unavailable-runtime error, but must not return mock agent output.
   - Demo seed conversations, fake projects, and fake file changes should not ship in the main UI.

2. **Configurable by design**
   - Model, API key, base URL, working directory, tool policy, permission mode, and max turns are first-class settings.
   - Defaults are allowed, but they should be visible and overrideable.
   - Secrets must not be hardcoded or committed. MVP can keep API keys in memory; a later phase should use the OS secure store.

3. **Codex-inspired, not Codex-copied**
   - Keep the efficient task flow: sidebar, active thread, streaming run, tool/diff visibility.
   - Avoid copying Codex text, exact layout, or product assumptions.
   - Prefer a quieter engineering-tool UI over marketing-style screens.

4. **Inspectable agent work**
   - Every run should expose assistant text, tool calls, approvals, errors, changed files, and runtime metadata.
   - The event stream is the source of truth.

5. **Incremental multi-agent path**
   - MVP can run one Claude agent.
   - The architecture should allow planner, worker, and reviewer agents later without rewriting the UI shell.

## Feature Map

### Workspace And Threads

Required:

- Create a new local thread.
- Select a workspace path / current working directory.
- Show empty state when no run has happened.
- Rename threads.
- Show run status per thread: idle, running, complete, error, cancelled.

Later:

- Persist projects, threads, and run history locally.
- Search threads.
- Archive/delete threads.
- Detect git branch and dirty state.
- Resume previous Claude sessions when supported.

### Runtime Settings

Required for the next MVP iteration:

- API key field.
- Base URL field.
- Model selector with common Claude models.
- Custom model ID input.
- Fallback model input.
- CWD / workspace path input.
- Max turns input.
- Permission mode selector.
- Allowed tools / disallowed tools editor.

Runtime mapping:

- `apiKey` maps to `ANTHROPIC_API_KEY` in the Claude Agent SDK process environment.
- `baseUrl` maps to `ANTHROPIC_BASE_URL`.
- `model`, `fallbackModel`, `cwd`, `maxTurns`, `allowedTools`, `disallowedTools`, `permissionMode`, and `systemPrompt` map to Claude Agent SDK query options.

Security:

- MVP stores API key in React memory only.
- Do not write API key to local JSON, SQLite, logs, test snapshots, or sidecar stderr.
- Later store secrets in macOS Keychain or Tauri stronghold/secure-store equivalent.

### Agent Run Flow

Required:

- Submit a prompt from the composer.
- Stream assistant text.
- Stream tool starts, tool deltas, tool stops.
- Show SDK errors.
- Keep the UI responsive while a run is active.
- Prevent duplicate submit while the current run is running.

Next:

- Cancel/stop run.
- Continue a run using session ID.
- Show raw event log in a diagnostics panel.
- Show token/cost/duration metadata when available.

### Tools, Files, And Diffs

Required:

- Display tool calls in the conversation or run details.
- Extract changed-file summaries when the SDK/runtime provides them.
- Show changed files in a diff panel.

Next:

- Generate real git diff snapshots from the workspace.
- Show per-file patches.
- Open changed files in editor / Finder.
- Approve or reject risky operations.
- Separate UI approval state from actual runtime permission decisions.

### Permission And Safety

Required:

- Show permission requests emitted by the SDK.
- Allow the user to configure SDK permission mode.
- Do not silently allow destructive operations in the app UI.

Next:

- Implement app-owned permission policy:
  - allow once
  - allow for thread
  - deny
- Classify shell, network, filesystem, git, and secret access.
- Persist permission decisions.
- Show why an operation needs approval.

### Multi-Agent Mode

MVP:

- Single Claude Agent SDK run.
- UI and protocol should avoid assumptions that only one internal agent exists.

Phase 2:

- Add planner mode:
  - Planner creates a task plan.
  - User approves plan.
  - Worker executes.
  - Reviewer checks output.

Phase 3:

- True multi-agent orchestration:
  - Planner agent
  - Implementation agent
  - Review agent
  - Optional debugging agent
- UI shows each agent lane, status, messages, tool calls, and outputs.
- Runs can be sequential first; parallel execution can come later.

### Local Storage

MVP:

- In-memory state is acceptable for the first usable demo.

Phase 1:

- Persist non-secret settings.
- Persist threads and run summaries.
- Persist event logs.

Phase 2:

- Persist diff snapshots.
- Persist approval decisions.
- Support session restore.

Never persist:

- API keys in plain text.
- Full environment dumps.
- Secret-looking tool outputs without redaction.

## Information Architecture

### Left Sidebar

Purpose: navigation and workspace context.

Contents:

- New thread button.
- Current workspace/project.
- Thread list.
- Thread status indicator.
- Settings entry.

Remove from current UI:

- Fake project names.
- Fake historical threads.
- Static account-looking settings row that does nothing.

### Center Run View

Purpose: active conversation and run progress.

Contents:

- Thread title.
- Status badge.
- Empty state when no messages exist.
- User prompts.
- Assistant text.
- Tool call summaries.
- Error messages.

Required actions:

- Submit prompt.
- Stop run.
- Copy output.

### Right Panel Or Settings Drawer

Purpose: operational controls and run inspection.

Tabs or sections:

- Run Settings
- Tools
- Files / Diff
- Logs
- Diagnostics

For the next MVP iteration, the settings drawer is more important than a full right panel. The right panel can come after the runtime settings are real.

### Composer

Purpose: task entry.

Contents:

- Prompt textarea.
- Send button.
- Compact current model indicator.
- Compact current workspace indicator.
- Button to open run settings.

Avoid:

- Hiding all runtime configuration behind a tiny model selector.
- Hardcoding one model as if it were the only supported path.

## Technical Architecture

```text
React Desktop UI
  -> AgentClient
  -> Tauri shell command bridge
  -> TypeScript sidecar
  -> Claude Agent SDK query()
  -> Normalized NDJSON events
  -> React run state
```

Shared protocol should include:

```ts
type ClaudeTurnRequest = {
  id?: string;
  prompt: string;
  cwd?: string;
  sessionId?: string;
  model?: string;
  fallbackModel?: string;
  baseUrl?: string;
  apiKey?: string;
  maxTurns?: number;
  allowedTools?: string[];
  disallowedTools?: string[];
  permissionMode?: string;
  systemPrompt?: string;
};
```

The sidecar should build SDK options like:

```ts
options: {
  cwd,
  model,
  fallbackModel,
  maxTurns,
  allowedTools,
  disallowedTools,
  permissionMode,
  systemPrompt,
  env: {
    ...process.env,
    ANTHROPIC_API_KEY: apiKey,
    ANTHROPIC_BASE_URL: baseUrl,
    CLAUDE_AGENT_SDK_CLIENT_APP: "codebench/0.1.0"
  }
}
```

Only include `ANTHROPIC_API_KEY` and `ANTHROPIC_BASE_URL` when the user provided non-empty values, so inherited environment variables still work.

## Delivery Phases

### Phase 0: Stabilize The Current MVP

Goal: make the current app honest and configurable.

Scope:

- Remove static seed/demo data.
- Add run settings UI.
- Pass preset/custom model, fallback model, base URL, API key, cwd, max turns, and permission mode to `client.submit`.
- Extend protocol and sidecar to inject SDK env.
- Keep API key in memory only.
- Preserve no-mock browser behavior.
- Update tests.

Acceptance:

- App opens with no fake historical conversations.
- User can configure preset model, custom model ID, fallback model, base URL, API key, and cwd.
- Submitted request includes configured values.
- Sidecar passes API key and base URL through SDK `options.env`.
- Tests cover settings submission and sidecar env mapping.

### Phase 1: Make Runs Inspectable

Goal: turn streaming output into a useful engineering workbench.

Scope:

- Tool call cards.
- Run detail panel.
- Stop/cancel.
- Raw event log.
- Better error surface.
- Changed files panel.

Acceptance:

- A run can be inspected without reading terminal logs.
- Errors explain whether the problem is missing key, bad endpoint, SDK failure, or sidecar failure.
- Tool calls are visible as structured records.

### Phase 2: Persistence

Goal: make the client usable across restarts.

Scope:

- Local SQLite or equivalent storage.
- Persist projects, threads, runs, events, settings, and diff summaries.
- Secure secret storage for API keys.
- Restore last workspace and active thread.

Acceptance:

- Restarting the app restores non-secret state.
- API key is stored only in secure storage after user opts in.
- Run history can be reopened.

### Phase 3: Permissions And Diffs

Goal: make agent edits safer and reviewable.

Scope:

- App-owned permission policy.
- Approval decisions.
- Git diff snapshots.
- File diff viewer.
- Open file location.
- Revert/apply workflow where technically safe.

Acceptance:

- Risky actions require explicit approval.
- File changes are reviewable.
- Permission history is visible.

### Phase 4: Product Multi-Agent Mode

Goal: support planner/worker/reviewer flows inside the app.

Scope:

- Multi-agent protocol model.
- Planner output view.
- Plan approval before execution.
- Worker and reviewer run lanes.
- Per-agent status and event streams.

Acceptance:

- User can run a task in single-agent or multi-agent mode.
- Multi-agent mode shows clear separation between planning, execution, and review.
- Agent outputs are traceable to the agent that produced them.

## Next Implementation Plan

The next implementation should only cover Phase 0.

Task order:

1. Extend protocol with runtime configuration fields.
2. Add sidecar tests for SDK env and model/fallback model mapping.
3. Implement sidecar env and model/fallback model mapping.
4. Replace seed data with empty real initial state.
5. Add `RunSettings` type and state.
6. Add settings UI with preset model, custom model ID, and fallback model fields.
7. Submit configured values through `AgentClient`.
8. Update UI tests.
9. Run desktop, sidecar, protocol, build, and Tauri checks.

Out of scope for Phase 0:

- SQLite persistence.
- Secure keychain storage.
- True multi-agent orchestration.
- Full diff viewer.
- Real permission decision loop.

## Open Decisions

- Whether the settings panel should live in the sidebar, right panel, or composer popover.
- Whether custom model IDs should be a free text field only, or a select plus custom field.
- Whether CWD should default to the repo root, Tauri app cwd, or last selected workspace.
- Which Claude models should be listed by default.
- Which secure storage backend should be used after MVP.
