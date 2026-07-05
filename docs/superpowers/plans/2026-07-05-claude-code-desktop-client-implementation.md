# Claude Code Desktop Client Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the first working vertical slice of a Tauri + React desktop client backed by a TypeScript Claude Agent SDK sidecar, with Codex-like threads, streaming events, permission prompts, diffs, and local persistence.

**Architecture:** The app is a pnpm monorepo. React runs in the Tauri webview, Rust owns the desktop shell and sidecar lifecycle, and a Node TypeScript sidecar owns `AgentRuntime` implementations. All cross-process data uses shared types from `packages/protocol`; subagents must not change this contract without routing the change through the main agent.

**Tech Stack:** Tauri v2, React, TypeScript, Vite, Rust, Node.js, pnpm workspaces, Vitest, React Testing Library, SQLite, Claude Agent SDK TypeScript, Claude CLI stream-json fallback.

---

## Scope Check

This plan implements one MVP vertical slice from the approved spec:

- Scaffold the monorepo and app shell.
- Define and freeze protocol types.
- Build a fake runtime first so UI, bridge, storage, permissions, and diff can be developed independently.
- Use subagents for UI, runtime, bridge, storage, and permission/diff modules after protocol is stable.
- Integrate Claude Agent SDK after the fake runtime flow works.

Cloud sync, team features, plugin marketplace, remote sandboxes, full worktree orchestration, and product-level multi-agent orchestration are excluded from this plan.

## Target File Structure

```text
package.json
pnpm-workspace.yaml
tsconfig.base.json
vitest.workspace.ts

apps/desktop/
  package.json
  index.html
  vite.config.ts
  src/main.tsx
  src/App.tsx
  src/app-shell/AppShell.tsx
  src/app-shell/AppShell.test.tsx
  src/agent/useAgentRun.ts
  src/agent/useAgentRun.test.tsx
  src/components/ThreadSidebar.tsx
  src/components/ChatTranscript.tsx
  src/components/ToolCard.tsx
  src/components/PermissionPrompt.tsx
  src/components/RightPanel.tsx
  src/styles.css

apps/agent-sidecar/
  package.json
  tsconfig.json
  src/index.ts
  src/stdio-json-rpc.ts
  src/runtimes/AgentRuntime.ts
  src/runtimes/FakeAgentRuntime.ts
  src/runtimes/ClaudeAgentSdkRuntime.ts
  src/runtimes/ClaudeCliRuntime.ts
  src/runtimes/FakeAgentRuntime.test.ts

packages/protocol/
  package.json
  tsconfig.json
  src/index.ts
  src/types.ts
  src/runtime-contract.ts
  src/fixtures.ts
  src/serialization.test.ts

packages/permissions/
  package.json
  tsconfig.json
  src/index.ts
  src/policy.ts
  src/policy.test.ts

packages/diff/
  package.json
  tsconfig.json
  src/index.ts
  src/git-diff.ts
  src/git-diff.test.ts

packages/storage/
  package.json
  tsconfig.json
  src/index.ts
  src/schema.ts
  src/event-store.ts
  src/event-store.test.ts

src-tauri/
  Cargo.toml
  tauri.conf.json
  capabilities/default.json
  src/main.rs
  src/sidecar.rs
  src/commands.rs
```

## Task 1: Monorepo and Tooling Scaffold

**Files:**
- Create: `package.json`
- Create: `pnpm-workspace.yaml`
- Create: `tsconfig.base.json`
- Create: `vitest.workspace.ts`
- Create: `apps/desktop/package.json`
- Create: `apps/desktop/index.html`
- Create: `apps/desktop/tsconfig.json`
- Create: `apps/desktop/vite.config.ts`
- Create: `apps/desktop/src/main.tsx`
- Create: `apps/desktop/src/App.tsx`
- Create: `apps/desktop/src/styles.css`
- Create: `apps/agent-sidecar/package.json`
- Create: `apps/agent-sidecar/tsconfig.json`
- Create: `src-tauri/Cargo.toml`
- Create: `src-tauri/tauri.conf.json`
- Create: `src-tauri/capabilities/default.json`
- Create: `src-tauri/src/main.rs`

- [ ] **Step 1: Create the root package files**

Create `package.json`:

```json
{
  "name": "claude-code-desktop-client",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tauri dev",
    "build": "pnpm -r build && tauri build",
    "test": "vitest --run",
    "typecheck": "pnpm -r typecheck",
    "lint": "pnpm -r lint",
    "sidecar:dev": "pnpm --filter @app/agent-sidecar dev"
  },
  "devDependencies": {
    "@tauri-apps/cli": "latest",
    "@testing-library/jest-dom": "latest",
    "@testing-library/react": "latest",
    "@testing-library/user-event": "latest",
    "@types/node": "latest",
    "@types/react": "latest",
    "@types/react-dom": "latest",
    "@vitejs/plugin-react": "latest",
    "jsdom": "latest",
    "typescript": "latest",
    "vite": "latest",
    "vitest": "latest"
  },
  "packageManager": "pnpm@latest"
}
```

Create `pnpm-workspace.yaml`:

```yaml
packages:
  - "apps/*"
  - "packages/*"
```

Create `tsconfig.base.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "useDefineForClassFields": true,
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "allowJs": false,
    "skipLibCheck": true,
    "esModuleInterop": true,
    "allowSyntheticDefaultImports": true,
    "strict": true,
    "forceConsistentCasingInFileNames": true,
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "resolveJsonModule": true,
    "isolatedModules": true,
    "noEmit": true,
    "jsx": "react-jsx"
  }
}
```

Create `vitest.workspace.ts`:

```ts
import { defineWorkspace } from "vitest/config";

export default defineWorkspace([
  "apps/desktop/vite.config.ts",
  "apps/agent-sidecar/vitest.config.ts",
  "packages/*/vitest.config.ts"
]);
```

- [ ] **Step 2: Create the desktop app skeleton**

Create `apps/desktop/package.json`:

```json
{
  "name": "@app/desktop",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc -b && vite build",
    "typecheck": "tsc --noEmit",
    "lint": "tsc --noEmit",
    "test": "vitest --run"
  },
  "dependencies": {
    "@tauri-apps/api": "latest",
    "react": "latest",
    "react-dom": "latest"
  },
  "devDependencies": {
    "@vitejs/plugin-react": "latest",
    "typescript": "latest",
    "vite": "latest",
    "vitest": "latest"
  }
}
```

Create `apps/desktop/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "composite": true,
    "types": ["vitest/globals", "@testing-library/jest-dom"]
  },
  "include": ["src", "vite.config.ts"]
}
```

Create `apps/desktop/index.html`:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Claude Code Desktop</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

Create `apps/desktop/vite.config.ts`:

```ts
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"]
  },
  server: {
    port: 1420,
    strictPort: true
  }
});
```

Create `apps/desktop/src/main.tsx`:

```tsx
import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
```

Create `apps/desktop/src/App.tsx`:

```tsx
export function App() {
  return (
    <main className="app-frame">
      <section className="empty-state">
        <h1>Claude Code Desktop</h1>
        <p>Workspace shell is ready for the first vertical slice.</p>
      </section>
    </main>
  );
}
```

Create `apps/desktop/src/styles.css`:

```css
:root {
  color: #1f2937;
  background: #f6f7f9;
  font-family:
    Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI",
    sans-serif;
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
}

.app-frame {
  min-height: 100vh;
  display: grid;
  place-items: center;
}

.empty-state {
  max-width: 520px;
  padding: 24px;
}
```

- [ ] **Step 3: Create the sidecar package skeleton**

Create `apps/agent-sidecar/package.json`:

```json
{
  "name": "@app/agent-sidecar",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx src/index.ts",
    "build": "tsc -p tsconfig.json",
    "typecheck": "tsc --noEmit -p tsconfig.json",
    "lint": "tsc --noEmit -p tsconfig.json",
    "test": "vitest --run"
  },
  "devDependencies": {
    "tsx": "latest",
    "typescript": "latest",
    "vitest": "latest"
  }
}
```

Create `apps/agent-sidecar/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "dist",
    "rootDir": "src",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "noEmit": false
  },
  "include": ["src"]
}
```

- [ ] **Step 4: Create minimal Tauri files**

Create `src-tauri/Cargo.toml`:

```toml
[package]
name = "claude-code-desktop"
version = "0.1.0"
description = "Codex-like desktop client backed by Claude Agent SDK"
authors = ["matrixy"]
edition = "2021"

[lib]
name = "claude_code_desktop_lib"
crate-type = ["staticlib", "cdylib", "rlib"]

[build-dependencies]
tauri-build = { version = "2", features = [] }

[dependencies]
serde = { version = "1", features = ["derive"] }
serde_json = "1"
tauri = { version = "2", features = [] }
tauri-plugin-shell = "2"
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

Create `src-tauri/tauri.conf.json`:

```json
{
  "$schema": "https://schema.tauri.app/config/2",
  "productName": "Claude Code Desktop",
  "version": "0.1.0",
  "identifier": "dev.matrixy.claude-code-desktop",
  "build": {
    "beforeDevCommand": "pnpm --filter @app/desktop dev",
    "devUrl": "http://localhost:1420",
    "beforeBuildCommand": "pnpm --filter @app/desktop build",
    "frontendDist": "../apps/desktop/dist"
  },
  "app": {
    "windows": [
      {
        "title": "Claude Code Desktop",
        "width": 1280,
        "height": 820,
        "minWidth": 960,
        "minHeight": 640
      }
    ],
    "security": {
      "csp": null
    }
  },
  "bundle": {
    "active": true,
    "targets": "all"
  }
}
```

Create `src-tauri/capabilities/default.json`:

```json
{
  "$schema": "../gen/schemas/desktop-schema.json",
  "identifier": "default",
  "description": "Default desktop permissions",
  "windows": ["main"],
  "permissions": ["core:default", "shell:allow-spawn", "shell:allow-execute"]
}
```

Create `src-tauri/src/main.rs`:

```rust
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .run(tauri::generate_context!())
        .expect("failed to run tauri app");
}
```

- [ ] **Step 5: Install dependencies**

Run:

```bash
corepack enable
pnpm install
```

Expected: `pnpm install` completes and writes `pnpm-lock.yaml`.

- [ ] **Step 6: Verify baseline**

Run:

```bash
pnpm typecheck
```

Expected: TypeScript exits with code 0 for packages that currently exist.

- [ ] **Step 7: Commit scaffold**

Run:

```bash
git add package.json pnpm-workspace.yaml tsconfig.base.json vitest.workspace.ts apps src-tauri pnpm-lock.yaml
git commit -m "chore: scaffold Tauri monorepo"
```

Expected: A commit is created with the scaffold files.

## Task 2: Protocol Package and Fake Runtime Contract

**Files:**
- Modify: `apps/desktop/package.json`
- Modify: `apps/agent-sidecar/package.json`
- Create: `packages/protocol/package.json`
- Create: `packages/protocol/tsconfig.json`
- Create: `packages/protocol/vitest.config.ts`
- Create: `packages/protocol/src/types.ts`
- Create: `packages/protocol/src/runtime-contract.ts`
- Create: `packages/protocol/src/fixtures.ts`
- Create: `packages/protocol/src/index.ts`
- Create: `packages/protocol/src/serialization.test.ts`

- [ ] **Step 1: Write protocol serialization tests**

Create `packages/protocol/src/serialization.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { fakeRunEvents } from "./fixtures";
import type { AppAgentEvent } from "./types";

describe("protocol serialization", () => {
  it("round-trips every fake event through JSON", () => {
    const encoded = JSON.stringify(fakeRunEvents);
    const decoded = JSON.parse(encoded) as AppAgentEvent[];

    expect(decoded).toEqual(fakeRunEvents);
    expect(decoded.map((event) => event.type)).toEqual([
      "run.started",
      "assistant.delta",
      "tool.started",
      "tool.output",
      "permission.requested",
      "permission.resolved",
      "diff.updated",
      "run.completed"
    ]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails before implementation**

Run:

```bash
pnpm --filter @workspace/protocol test
```

Expected: FAIL because the package and source files are not implemented.

- [ ] **Step 3: Implement the protocol package**

Create `packages/protocol/package.json`:

```json
{
  "name": "@workspace/protocol",
  "private": true,
  "type": "module",
  "main": "dist/index.js",
  "types": "dist/index.d.ts",
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "typecheck": "tsc --noEmit -p tsconfig.json",
    "lint": "tsc --noEmit -p tsconfig.json",
    "test": "vitest --run"
  },
  "devDependencies": {
    "typescript": "latest",
    "vitest": "latest"
  }
}
```

Create `packages/protocol/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "dist",
    "rootDir": "src",
    "declaration": true,
    "emitDeclarationOnly": false,
    "noEmit": false,
    "module": "NodeNext",
    "moduleResolution": "NodeNext"
  },
  "include": ["src"]
}
```

Create `packages/protocol/vitest.config.ts`:

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node"
  }
});
```

Create `packages/protocol/src/types.ts`:

```ts
export type RunStatus = "queued" | "running" | "blocked" | "completed" | "failed" | "cancelled";

export type WorkspaceId = string;
export type ThreadId = string;
export type RunId = string;

export type StartRunInput = {
  workspaceId: WorkspaceId;
  workspacePath: string;
  threadId: ThreadId;
  prompt: string;
  runtime: "fake" | "claude-agent-sdk" | "claude-cli";
};

export type ContinueRunInput = {
  runId: RunId;
  threadId: ThreadId;
  prompt: string;
};

export type ToolCall = {
  id: string;
  name: string;
  input: Record<string, unknown>;
  risk: "low" | "medium" | "high";
};

export type ToolResult = {
  exitCode?: number;
  output: string;
};

export type PermissionRequest = {
  id: string;
  runId: RunId;
  risk: "low" | "medium" | "high";
  action: "shell" | "filesystem" | "network" | "git" | "secret";
  summary: string;
  command?: string;
  paths?: string[];
  allowOnce: boolean;
  allowForThread: boolean;
};

export type PermissionDecision = {
  requestId: string;
  runId: RunId;
  decision: "allow_once" | "allow_for_thread" | "deny";
  decidedAt: string;
};

export type DiffFileSummary = {
  path: string;
  status: "added" | "modified" | "deleted" | "renamed";
  additions: number;
  deletions: number;
};

export type RunResult = {
  summary: string;
  changedFiles: number;
};

export type AppError = {
  code: string;
  message: string;
  recoverable: boolean;
};

export type AppAgentEvent =
  | { type: "run.started"; runId: RunId; threadId: ThreadId; workspaceId: WorkspaceId }
  | { type: "assistant.delta"; runId: RunId; text: string }
  | { type: "assistant.message"; runId: RunId; messageId: string; text: string }
  | { type: "tool.started"; runId: RunId; toolCall: ToolCall }
  | { type: "tool.output"; runId: RunId; toolCallId: string; chunk: string }
  | { type: "tool.completed"; runId: RunId; toolCallId: string; result: ToolResult }
  | { type: "permission.requested"; runId: RunId; request: PermissionRequest }
  | { type: "permission.resolved"; runId: RunId; decision: PermissionDecision }
  | { type: "diff.updated"; runId: RunId; files: DiffFileSummary[] }
  | { type: "run.completed"; runId: RunId; result: RunResult }
  | { type: "run.cancelled"; runId: RunId; reason?: string }
  | { type: "run.failed"; runId: RunId; error: AppError };
```

Create `packages/protocol/src/runtime-contract.ts`:

```ts
import type { AppAgentEvent, ContinueRunInput, PermissionDecision, RunId, StartRunInput } from "./types";

export interface AgentRuntime {
  startRun(input: StartRunInput): AsyncIterable<AppAgentEvent>;
  continueRun(input: ContinueRunInput): AsyncIterable<AppAgentEvent>;
  cancelRun(runId: RunId): Promise<void>;
  resolvePermission(decision: PermissionDecision): Promise<void>;
}
```

Create `packages/protocol/src/fixtures.ts`:

```ts
import type { AppAgentEvent } from "./types";

export const fakeRunEvents: AppAgentEvent[] = [
  { type: "run.started", runId: "run-1", threadId: "thread-1", workspaceId: "workspace-1" },
  { type: "assistant.delta", runId: "run-1", text: "I will inspect the project." },
  {
    type: "tool.started",
    runId: "run-1",
    toolCall: {
      id: "tool-1",
      name: "Bash",
      input: { command: "pnpm test" },
      risk: "medium"
    }
  },
  { type: "tool.output", runId: "run-1", toolCallId: "tool-1", chunk: "tests running\n" },
  {
    type: "permission.requested",
    runId: "run-1",
    request: {
      id: "perm-1",
      runId: "run-1",
      risk: "medium",
      action: "shell",
      summary: "Run the test suite",
      command: "pnpm test",
      allowOnce: true,
      allowForThread: true
    }
  },
  {
    type: "permission.resolved",
    runId: "run-1",
    decision: {
      requestId: "perm-1",
      runId: "run-1",
      decision: "allow_once",
      decidedAt: "2026-07-05T12:00:00.000Z"
    }
  },
  {
    type: "diff.updated",
    runId: "run-1",
    files: [{ path: "src/App.tsx", status: "modified", additions: 12, deletions: 3 }]
  },
  {
    type: "run.completed",
    runId: "run-1",
    result: { summary: "Updated the app shell.", changedFiles: 1 }
  }
];
```

Create `packages/protocol/src/index.ts`:

```ts
export * from "./types";
export * from "./runtime-contract";
export * from "./fixtures";
```

- [ ] **Step 4: Add protocol as a workspace dependency where it is consumed**

Modify `apps/desktop/package.json` so `dependencies` contains:

```json
{
  "@tauri-apps/api": "latest",
  "@workspace/protocol": "workspace:*",
  "react": "latest",
  "react-dom": "latest"
}
```

Modify `apps/agent-sidecar/package.json` so it contains this `dependencies` block before `devDependencies`:

```json
{
  "@workspace/protocol": "workspace:*"
}
```

- [ ] **Step 5: Run protocol tests**

Run:

```bash
pnpm --filter @workspace/protocol test
```

Expected: PASS.

- [ ] **Step 6: Freeze protocol for subagents**

Run:

```bash
pnpm --filter @workspace/protocol typecheck
git add packages/protocol apps/desktop/package.json apps/agent-sidecar/package.json
git commit -m "feat: define agent protocol contract"
```

Expected: A commit is created. After this commit, subagents must treat `packages/protocol` as read-only unless the main agent approves a contract change.

## Task 3: Runtime Sidecar with FakeAgentRuntime

**Files:**
- Create: `apps/agent-sidecar/vitest.config.ts`
- Create: `apps/agent-sidecar/src/runtimes/AgentRuntime.ts`
- Create: `apps/agent-sidecar/src/runtimes/FakeAgentRuntime.ts`
- Create: `apps/agent-sidecar/src/runtimes/FakeAgentRuntime.test.ts`
- Create: `apps/agent-sidecar/src/stdio-json-rpc.ts`
- Create: `apps/agent-sidecar/src/index.ts`

- [ ] **Step 1: Dispatch Runtime subagent**

Dispatch one subagent with this assignment:

```text
Own paths:
- apps/agent-sidecar/src/**
- apps/agent-sidecar/vitest.config.ts

Do not modify:
- packages/protocol/**
- apps/desktop/**
- src-tauri/**

Goal:
Implement FakeAgentRuntime and a stdio JSON-lines sidecar loop using the frozen protocol.
```

- [ ] **Step 2: Write FakeAgentRuntime tests**

Create `apps/agent-sidecar/src/runtimes/FakeAgentRuntime.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { FakeAgentRuntime } from "./FakeAgentRuntime";

describe("FakeAgentRuntime", () => {
  it("streams a deterministic run", async () => {
    const runtime = new FakeAgentRuntime();
    const events = [];

    for await (const event of runtime.startRun({
      workspaceId: "workspace-1",
      workspacePath: "/tmp/workspace",
      threadId: "thread-1",
      prompt: "make a change",
      runtime: "fake"
    })) {
      events.push(event);
    }

    expect(events.at(0)).toMatchObject({ type: "run.started", runId: "run-1" });
    expect(events.some((event) => event.type === "permission.requested")).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: "run.completed" });
  });
});
```

- [ ] **Step 3: Run runtime test to verify it fails**

Run:

```bash
pnpm --filter @app/agent-sidecar test
```

Expected: FAIL because `FakeAgentRuntime` does not exist.

- [ ] **Step 4: Implement runtime files**

Create `apps/agent-sidecar/vitest.config.ts`:

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node"
  }
});
```

Create `apps/agent-sidecar/src/runtimes/AgentRuntime.ts`:

```ts
export type {
  AgentRuntime,
  AppAgentEvent,
  ContinueRunInput,
  PermissionDecision,
  StartRunInput
} from "@workspace/protocol";
```

Create `apps/agent-sidecar/src/runtimes/FakeAgentRuntime.ts`:

```ts
import { fakeRunEvents, type AgentRuntime, type AppAgentEvent, type ContinueRunInput, type PermissionDecision, type RunId, type StartRunInput } from "@workspace/protocol";

export class FakeAgentRuntime implements AgentRuntime {
  private cancelled = new Set<RunId>();
  private decisions = new Map<string, PermissionDecision>();

  async *startRun(input: StartRunInput): AsyncIterable<AppAgentEvent> {
    for (const event of fakeRunEvents) {
      if (this.cancelled.has(event.runId)) {
        yield { type: "run.cancelled", runId: event.runId, reason: "User cancelled the run" };
        return;
      }

      if (event.type === "run.started") {
        yield {
          ...event,
          threadId: input.threadId,
          workspaceId: input.workspaceId
        };
      } else {
        yield event;
      }
    }
  }

  async *continueRun(input: ContinueRunInput): AsyncIterable<AppAgentEvent> {
    yield { type: "assistant.delta", runId: input.runId, text: `Continuing: ${input.prompt}` };
    yield { type: "run.completed", runId: input.runId, result: { summary: "Continuation complete.", changedFiles: 0 } };
  }

  async cancelRun(runId: RunId): Promise<void> {
    this.cancelled.add(runId);
  }

  async resolvePermission(decision: PermissionDecision): Promise<void> {
    this.decisions.set(decision.requestId, decision);
  }
}
```

Create `apps/agent-sidecar/src/stdio-json-rpc.ts`:

```ts
import { createInterface } from "node:readline";
import type { AgentRuntime, PermissionDecision, StartRunInput } from "@workspace/protocol";

type Request =
  | { id: string; method: "startRun"; params: StartRunInput }
  | { id: string; method: "resolvePermission"; params: PermissionDecision }
  | { id: string; method: "cancelRun"; params: { runId: string } };

type Response =
  | { id: string; ok: true }
  | { id: string; ok: false; error: string };

export function writeJsonLine(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

export async function handleRequest(runtime: AgentRuntime, request: Request): Promise<Response> {
  try {
    if (request.method === "startRun") {
      for await (const event of runtime.startRun(request.params)) {
        writeJsonLine({ stream: request.id, event });
      }
      return { id: request.id, ok: true };
    }

    if (request.method === "resolvePermission") {
      await runtime.resolvePermission(request.params);
      return { id: request.id, ok: true };
    }

    await runtime.cancelRun(request.params.runId);
    return { id: request.id, ok: true };
  } catch (error) {
    return {
      id: request.id,
      ok: false,
      error: error instanceof Error ? error.message : "Unknown sidecar error"
    };
  }
}

export function startStdioServer(runtime: AgentRuntime): void {
  const input = createInterface({ input: process.stdin });

  input.on("line", (line) => {
    void (async () => {
      const request = JSON.parse(line) as Request;
      const response = await handleRequest(runtime, request);
      writeJsonLine(response);
    })();
  });
}
```

Create `apps/agent-sidecar/src/index.ts`:

```ts
import { FakeAgentRuntime } from "./runtimes/FakeAgentRuntime";
import { startStdioServer } from "./stdio-json-rpc";

startStdioServer(new FakeAgentRuntime());
```

- [ ] **Step 5: Run runtime tests**

Run:

```bash
pnpm --filter @app/agent-sidecar test
```

Expected: PASS.

- [ ] **Step 6: Commit runtime sidecar**

Run:

```bash
git add apps/agent-sidecar
git commit -m "feat: add fake agent sidecar runtime"
```

Expected: A commit is created.

## Task 4: Permission and Diff Packages

**Files:**
- Create: `packages/permissions/package.json`
- Create: `packages/permissions/tsconfig.json`
- Create: `packages/permissions/vitest.config.ts`
- Create: `packages/permissions/src/index.ts`
- Create: `packages/permissions/src/policy.ts`
- Create: `packages/permissions/src/policy.test.ts`
- Create: `packages/diff/package.json`
- Create: `packages/diff/tsconfig.json`
- Create: `packages/diff/vitest.config.ts`
- Create: `packages/diff/src/index.ts`
- Create: `packages/diff/src/git-diff.ts`
- Create: `packages/diff/src/git-diff.test.ts`

- [ ] **Step 1: Dispatch Permission and Diff subagent**

Dispatch one subagent with this assignment:

```text
Own paths:
- packages/permissions/**
- packages/diff/**

Do not modify:
- packages/protocol/**
- apps/**
- src-tauri/**

Goal:
Implement deterministic permission classification and git diff parsing helpers.
```

- [ ] **Step 2: Write permission policy tests**

Create `packages/permissions/src/policy.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { classifyPermission } from "./policy";

describe("classifyPermission", () => {
  it("allows safe workspace reads", () => {
    expect(classifyPermission({ kind: "read", path: "/repo/src/App.tsx", workspacePath: "/repo" })).toEqual({
      decision: "allow",
      risk: "low",
      reason: "Read inside workspace"
    });
  });

  it("asks for shell commands", () => {
    expect(classifyPermission({ kind: "shell", command: "pnpm install", workspacePath: "/repo" })).toMatchObject({
      decision: "ask",
      risk: "medium"
    });
  });

  it("asks for writes outside workspace", () => {
    expect(classifyPermission({ kind: "write", path: "/etc/hosts", workspacePath: "/repo" })).toMatchObject({
      decision: "ask",
      risk: "high"
    });
  });
});
```

- [ ] **Step 3: Write diff parser tests**

Create `packages/diff/src/git-diff.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { parseNumstat } from "./git-diff";

describe("parseNumstat", () => {
  it("parses git numstat output", () => {
    expect(parseNumstat("12\t3\tsrc/App.tsx\n-\t-\tassets/logo.png\n")).toEqual([
      { path: "src/App.tsx", status: "modified", additions: 12, deletions: 3 },
      { path: "assets/logo.png", status: "modified", additions: 0, deletions: 0 }
    ]);
  });
});
```

- [ ] **Step 4: Run tests to verify they fail**

Run:

```bash
pnpm --filter @workspace/permissions test
pnpm --filter @workspace/diff test
```

Expected: FAIL because package files are not implemented.

- [ ] **Step 5: Implement permission package**

Create `packages/permissions/package.json`:

```json
{
  "name": "@workspace/permissions",
  "private": true,
  "type": "module",
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "typecheck": "tsc --noEmit -p tsconfig.json",
    "lint": "tsc --noEmit -p tsconfig.json",
    "test": "vitest --run"
  },
  "devDependencies": {
    "typescript": "latest",
    "vitest": "latest"
  }
}
```

Create `packages/permissions/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "dist",
    "rootDir": "src",
    "declaration": true,
    "emitDeclarationOnly": false,
    "noEmit": false,
    "module": "NodeNext",
    "moduleResolution": "NodeNext"
  },
  "include": ["src"]
}
```

Create `packages/permissions/vitest.config.ts`:

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node"
  }
});
```

Create `packages/permissions/src/policy.ts`:

```ts
import path from "node:path";

export type PermissionCheck =
  | { kind: "read"; path: string; workspacePath: string }
  | { kind: "write"; path: string; workspacePath: string }
  | { kind: "delete"; path: string; workspacePath: string }
  | { kind: "shell"; command: string; workspacePath: string }
  | { kind: "network"; url: string; workspacePath: string }
  | { kind: "git"; command: string; workspacePath: string }
  | { kind: "secret"; name: string; workspacePath: string };

export type PermissionClassification = {
  decision: "allow" | "ask" | "deny";
  risk: "low" | "medium" | "high";
  reason: string;
};

function isInsideWorkspace(targetPath: string, workspacePath: string): boolean {
  const relative = path.relative(path.resolve(workspacePath), path.resolve(targetPath));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export function classifyPermission(check: PermissionCheck): PermissionClassification {
  if (check.kind === "read" && isInsideWorkspace(check.path, check.workspacePath)) {
    return { decision: "allow", risk: "low", reason: "Read inside workspace" };
  }

  if (check.kind === "write" && isInsideWorkspace(check.path, check.workspacePath)) {
    return { decision: "allow", risk: "low", reason: "Write inside workspace" };
  }

  if (check.kind === "shell") {
    const destructive = /\b(rm|sudo|chmod|chown|git\s+reset|git\s+push)\b/.test(check.command);
    return {
      decision: "ask",
      risk: destructive ? "high" : "medium",
      reason: "Shell commands require approval"
    };
  }

  if (check.kind === "git") {
    return { decision: "ask", risk: "medium", reason: "Git operation requires approval" };
  }

  if (check.kind === "network") {
    return { decision: "ask", risk: "medium", reason: "Network access requires approval" };
  }

  if (check.kind === "secret") {
    return { decision: "ask", risk: "high", reason: "Secret access requires approval" };
  }

  return { decision: "ask", risk: "high", reason: "Operation crosses workspace boundary" };
}
```

Create `packages/permissions/src/index.ts`:

```ts
export * from "./policy";
```

- [ ] **Step 6: Implement diff package**

Create `packages/diff/package.json`:

```json
{
  "name": "@workspace/diff",
  "private": true,
  "type": "module",
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "typecheck": "tsc --noEmit -p tsconfig.json",
    "lint": "tsc --noEmit -p tsconfig.json",
    "test": "vitest --run"
  },
  "dependencies": {
    "@workspace/protocol": "workspace:*"
  },
  "devDependencies": {
    "typescript": "latest",
    "vitest": "latest"
  }
}
```

Create `packages/diff/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "dist",
    "rootDir": "src",
    "declaration": true,
    "emitDeclarationOnly": false,
    "noEmit": false,
    "module": "NodeNext",
    "moduleResolution": "NodeNext"
  },
  "include": ["src"]
}
```

Create `packages/diff/vitest.config.ts`:

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node"
  }
});
```

Create `packages/diff/src/git-diff.ts`:

```ts
import type { DiffFileSummary } from "@workspace/protocol";

export function parseNumstat(output: string): DiffFileSummary[] {
  return output
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      const [additionsRaw, deletionsRaw, filePath] = line.split("\t");
      return {
        path: filePath,
        status: "modified",
        additions: additionsRaw === "-" ? 0 : Number(additionsRaw),
        deletions: deletionsRaw === "-" ? 0 : Number(deletionsRaw)
      };
    });
}
```

Create `packages/diff/src/index.ts`:

```ts
export * from "./git-diff";
```

- [ ] **Step 7: Run tests and commit**

Run:

```bash
pnpm --filter @workspace/permissions test
pnpm --filter @workspace/diff test
git add packages/permissions packages/diff
git commit -m "feat: add permission policy and diff parser"
```

Expected: Both package tests pass and a commit is created.

## Task 5: Storage Package with Event Replay

**Files:**
- Create: `packages/storage/package.json`
- Create: `packages/storage/tsconfig.json`
- Create: `packages/storage/vitest.config.ts`
- Create: `packages/storage/src/index.ts`
- Create: `packages/storage/src/schema.ts`
- Create: `packages/storage/src/event-store.ts`
- Create: `packages/storage/src/event-store.test.ts`

- [ ] **Step 1: Dispatch Storage subagent**

Dispatch one subagent with this assignment:

```text
Own paths:
- packages/storage/**

Do not modify:
- packages/protocol/**
- apps/**
- src-tauri/**

Goal:
Implement schema strings and an in-memory event store first. SQLite driver wiring can be added after scaffold dependency choices are verified.
```

- [ ] **Step 2: Write event store tests**

Create `packages/storage/src/event-store.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { fakeRunEvents } from "@workspace/protocol";
import { InMemoryEventStore } from "./event-store";

describe("InMemoryEventStore", () => {
  it("appends events with stable sequence numbers", async () => {
    const store = new InMemoryEventStore();
    await store.appendRunEvents("run-1", fakeRunEvents);

    const events = await store.listRunEvents("run-1");

    expect(events).toHaveLength(fakeRunEvents.length);
    expect(events[0]).toMatchObject({ sequence: 1, event: fakeRunEvents[0] });
    expect(events.at(-1)).toMatchObject({ sequence: fakeRunEvents.length });
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run:

```bash
pnpm --filter @workspace/storage test
```

Expected: FAIL because storage files are not implemented.

- [ ] **Step 4: Implement storage files**

Create `packages/storage/package.json`:

```json
{
  "name": "@workspace/storage",
  "private": true,
  "type": "module",
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "typecheck": "tsc --noEmit -p tsconfig.json",
    "lint": "tsc --noEmit -p tsconfig.json",
    "test": "vitest --run"
  },
  "dependencies": {
    "@workspace/protocol": "workspace:*"
  },
  "devDependencies": {
    "typescript": "latest",
    "vitest": "latest"
  }
}
```

Create `packages/storage/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "dist",
    "rootDir": "src",
    "declaration": true,
    "emitDeclarationOnly": false,
    "noEmit": false,
    "module": "NodeNext",
    "moduleResolution": "NodeNext"
  },
  "include": ["src"]
}
```

Create `packages/storage/vitest.config.ts`:

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node"
  }
});
```

Create `packages/storage/src/schema.ts`:

```ts
export const sqliteSchema = [
  `create table if not exists projects (
    id text primary key,
    name text not null,
    workspace_path text not null,
    created_at text not null,
    updated_at text not null,
    last_opened_at text
  )`,
  `create table if not exists threads (
    id text primary key,
    project_id text not null,
    title text not null,
    status text not null,
    created_at text not null,
    updated_at text not null
  )`,
  `create table if not exists runs (
    id text primary key,
    thread_id text not null,
    status text not null,
    runtime text not null,
    started_at text not null,
    completed_at text,
    error_json text
  )`,
  `create table if not exists events (
    id text primary key,
    run_id text not null,
    sequence integer not null,
    event_type text not null,
    payload_json text not null,
    created_at text not null
  )`,
  `create unique index if not exists events_run_sequence_idx on events (run_id, sequence)`
];
```

Create `packages/storage/src/event-store.ts`:

```ts
import type { AppAgentEvent } from "@workspace/protocol";

export type StoredAgentEvent = {
  runId: string;
  sequence: number;
  event: AppAgentEvent;
  createdAt: string;
};

export class InMemoryEventStore {
  private events = new Map<string, StoredAgentEvent[]>();

  async appendRunEvents(runId: string, events: AppAgentEvent[]): Promise<void> {
    const existing = this.events.get(runId) ?? [];
    const nextEvents = events.map((event, index) => ({
      runId,
      sequence: existing.length + index + 1,
      event,
      createdAt: new Date(0).toISOString()
    }));
    this.events.set(runId, [...existing, ...nextEvents]);
  }

  async listRunEvents(runId: string): Promise<StoredAgentEvent[]> {
    return [...(this.events.get(runId) ?? [])];
  }
}
```

Create `packages/storage/src/index.ts`:

```ts
export * from "./schema";
export * from "./event-store";
```

- [ ] **Step 5: Run tests and commit**

Run:

```bash
pnpm --filter @workspace/storage test
git add packages/storage
git commit -m "feat: add event storage foundation"
```

Expected: Storage tests pass and a commit is created.

## Task 6: Tauri Bridge to Sidecar

**Files:**
- Modify: `src-tauri/src/main.rs`
- Create: `src-tauri/src/commands.rs`
- Create: `src-tauri/src/sidecar.rs`

- [ ] **Step 1: Dispatch Bridge subagent**

Dispatch one subagent with this assignment:

```text
Own paths:
- src-tauri/src/**
- src-tauri/Cargo.toml
- src-tauri/tauri.conf.json
- src-tauri/capabilities/default.json

Do not modify:
- packages/**
- apps/desktop/**
- apps/agent-sidecar/**

Goal:
Expose Tauri commands for starting fake runs and stream sidecar events to the frontend. Use Tauri Channel or app events; prefer Channel for request-scoped streaming.
```

- [ ] **Step 2: Implement command boundary**

Create `src-tauri/src/commands.rs`:

```rust
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartRunRequest {
    pub workspace_id: String,
    pub workspace_path: String,
    pub thread_id: String,
    pub prompt: String,
    pub runtime: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BridgeEvent {
    pub payload_json: String,
}

#[tauri::command]
pub async fn start_agent_run(
    request: StartRunRequest,
    on_event: Channel<BridgeEvent>,
) -> Result<(), String> {
    let started = serde_json::json!({
        "type": "run.started",
        "runId": "run-1",
        "threadId": request.thread_id,
        "workspaceId": request.workspace_id
    });

    let delta = serde_json::json!({
        "type": "assistant.delta",
        "runId": "run-1",
        "text": format!("Received prompt for {}: {}", request.workspace_path, request.prompt)
    });

    let completed = serde_json::json!({
        "type": "run.completed",
        "runId": "run-1",
        "result": {
            "summary": format!("{} runtime completed.", request.runtime),
            "changedFiles": 0
        }
    });

    for payload in [started, delta, completed] {
        on_event
            .send(BridgeEvent {
                payload_json: payload.to_string(),
            })
            .map_err(|error| error.to_string())?;
    }

    Ok(())
}
```

Create `src-tauri/src/sidecar.rs`:

```rust
pub const AGENT_SIDECAR_NAME: &str = "agent-sidecar";
```

Modify `src-tauri/src/main.rs`:

```rust
mod commands;
mod sidecar;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![commands::start_agent_run])
        .run(tauri::generate_context!())
        .expect("failed to run tauri app");
}
```

- [ ] **Step 3: Verify Rust compiles**

Run:

```bash
cargo check --manifest-path src-tauri/Cargo.toml
```

Expected: PASS.

- [ ] **Step 4: Commit bridge**

Run:

```bash
git add src-tauri
git commit -m "feat: add Tauri agent run bridge"
```

Expected: A commit is created.

## Task 7: React Workbench UI Against Fake Stream

**Files:**
- Create: `apps/desktop/src/test-setup.ts`
- Create: `apps/desktop/src/agent/useAgentRun.ts`
- Create: `apps/desktop/src/agent/useAgentRun.test.tsx`
- Create: `apps/desktop/src/components/ThreadSidebar.tsx`
- Create: `apps/desktop/src/components/ChatTranscript.tsx`
- Create: `apps/desktop/src/components/ToolCard.tsx`
- Create: `apps/desktop/src/components/PermissionPrompt.tsx`
- Create: `apps/desktop/src/components/RightPanel.tsx`
- Create: `apps/desktop/src/app-shell/AppShell.tsx`
- Create: `apps/desktop/src/app-shell/AppShell.test.tsx`
- Modify: `apps/desktop/src/App.tsx`
- Modify: `apps/desktop/src/styles.css`

- [ ] **Step 1: Dispatch UI subagent**

Dispatch one subagent with this assignment:

```text
Own paths:
- apps/desktop/src/**
- apps/desktop/vite.config.ts
- apps/desktop/package.json

Do not modify:
- packages/protocol/**
- apps/agent-sidecar/**
- src-tauri/**

Goal:
Build the three-column Codex-like workbench using protocol fixtures and the Tauri command bridge shape.
```

- [ ] **Step 2: Write UI tests**

Create `apps/desktop/src/test-setup.ts`:

```ts
import "@testing-library/jest-dom/vitest";
```

Create `apps/desktop/src/app-shell/AppShell.test.tsx`:

```tsx
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppShell } from "./AppShell";

describe("AppShell", () => {
  it("renders the Codex-like workbench regions", () => {
    render(<AppShell />);

    expect(screen.getByRole("navigation", { name: "Threads" })).toBeInTheDocument();
    expect(screen.getByRole("main", { name: "Transcript" })).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Run details" })).toBeInTheDocument();
    expect(screen.getByText("Diff")).toBeInTheDocument();
  });
});
```

- [ ] **Step 3: Run UI test to verify it fails**

Run:

```bash
pnpm --filter @app/desktop test
```

Expected: FAIL because `AppShell` is not implemented.

- [ ] **Step 4: Implement UI components**

Create `apps/desktop/src/components/ThreadSidebar.tsx`:

```tsx
export function ThreadSidebar() {
  return (
    <nav className="sidebar" aria-label="Threads">
      <div className="sidebar-header">Claude Code</div>
      <button className="primary-action">New thread</button>
      <div className="thread-item active">
        <span>Workspace setup</span>
        <small>Running</small>
      </div>
      <div className="thread-item">
        <span>Diff review</span>
        <small>Idle</small>
      </div>
    </nav>
  );
}
```

Create `apps/desktop/src/components/ChatTranscript.tsx`:

```tsx
import { fakeRunEvents } from "@workspace/protocol";
import { PermissionPrompt } from "./PermissionPrompt";
import { ToolCard } from "./ToolCard";

export function ChatTranscript() {
  return (
    <main className="transcript" aria-label="Transcript">
      <header className="thread-header">
        <h1>Workspace setup</h1>
        <span className="status-pill">B permissions</span>
      </header>
      <div className="message user-message">Create the first desktop client slice.</div>
      {fakeRunEvents.map((event, index) => {
        if (event.type === "assistant.delta") {
          return <div className="message assistant-message" key={index}>{event.text}</div>;
        }
        if (event.type === "tool.started") {
          return <ToolCard key={index} toolCall={event.toolCall} />;
        }
        if (event.type === "permission.requested") {
          return <PermissionPrompt key={index} request={event.request} />;
        }
        return null;
      })}
    </main>
  );
}
```

Create `apps/desktop/src/components/ToolCard.tsx`:

```tsx
import type { ToolCall } from "@workspace/protocol";

export function ToolCard({ toolCall }: { toolCall: ToolCall }) {
  return (
    <section className="tool-card">
      <div>
        <strong>{toolCall.name}</strong>
        <span className="risk">{toolCall.risk}</span>
      </div>
      <pre>{JSON.stringify(toolCall.input, null, 2)}</pre>
    </section>
  );
}
```

Create `apps/desktop/src/components/PermissionPrompt.tsx`:

```tsx
import type { PermissionRequest } from "@workspace/protocol";

export function PermissionPrompt({ request }: { request: PermissionRequest }) {
  return (
    <section className="permission-card">
      <div>
        <strong>{request.summary}</strong>
        <span className="risk">{request.risk}</span>
      </div>
      {request.command ? <code>{request.command}</code> : null}
      <div className="permission-actions">
        <button>Allow once</button>
        <button>Allow for thread</button>
        <button className="secondary">Deny</button>
      </div>
    </section>
  );
}
```

Create `apps/desktop/src/components/RightPanel.tsx`:

```tsx
import { fakeRunEvents } from "@workspace/protocol";

export function RightPanel() {
  const diffEvent = fakeRunEvents.find((event) => event.type === "diff.updated");
  const files = diffEvent?.type === "diff.updated" ? diffEvent.files : [];

  return (
    <aside className="right-panel" aria-label="Run details">
      <div className="tabs">
        <button className="active-tab">Diff</button>
        <button>Terminal log</button>
        <button>Files</button>
      </div>
      <div className="diff-list">
        {files.map((file) => (
          <div className="diff-row" key={file.path}>
            <span>{file.path}</span>
            <small>+{file.additions} -{file.deletions}</small>
          </div>
        ))}
      </div>
    </aside>
  );
}
```

Create `apps/desktop/src/app-shell/AppShell.tsx`:

```tsx
import { ChatTranscript } from "../components/ChatTranscript";
import { RightPanel } from "../components/RightPanel";
import { ThreadSidebar } from "../components/ThreadSidebar";

export function AppShell() {
  return (
    <div className="workbench">
      <ThreadSidebar />
      <ChatTranscript />
      <RightPanel />
    </div>
  );
}
```

Modify `apps/desktop/src/App.tsx`:

```tsx
import { AppShell } from "./app-shell/AppShell";

export function App() {
  return <AppShell />;
}
```

Replace `apps/desktop/src/styles.css` with:

```css
:root {
  color: #1f2937;
  background: #f6f7f9;
  font-family:
    Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI",
    sans-serif;
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
}

button {
  font: inherit;
}

.workbench {
  min-height: 100vh;
  display: grid;
  grid-template-columns: 260px minmax(420px, 1fr) 360px;
  background: #eef1f5;
}

.sidebar,
.transcript,
.right-panel {
  min-width: 0;
  min-height: 100vh;
}

.sidebar {
  background: #20242c;
  color: #f8fafc;
  padding: 16px;
}

.sidebar-header {
  font-weight: 700;
  margin-bottom: 14px;
}

.primary-action,
.permission-actions button {
  border: 1px solid #cbd5e1;
  background: #ffffff;
  border-radius: 6px;
  padding: 8px 10px;
}

.primary-action {
  width: 100%;
  margin-bottom: 16px;
}

.thread-item {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  padding: 10px;
  border-radius: 6px;
  color: #dbe3ef;
}

.thread-item.active {
  background: #343a46;
}

.transcript {
  padding: 20px;
  overflow: auto;
  background: #ffffff;
}

.thread-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 18px;
}

.thread-header h1 {
  font-size: 20px;
  margin: 0;
}

.status-pill,
.risk {
  border-radius: 999px;
  padding: 3px 8px;
  background: #e2e8f0;
  color: #334155;
  font-size: 12px;
}

.message,
.tool-card,
.permission-card {
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 12px;
  margin-bottom: 12px;
}

.user-message {
  background: #f8fafc;
}

.assistant-message {
  background: #fffdf7;
}

.tool-card pre {
  overflow: auto;
  margin-bottom: 0;
}

.permission-actions {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}

.permission-actions .secondary {
  background: #f8fafc;
}

.right-panel {
  border-left: 1px solid #d9dee7;
  background: #f8fafc;
  padding: 14px;
}

.tabs {
  display: flex;
  gap: 8px;
  margin-bottom: 14px;
}

.tabs button {
  border: 1px solid #cbd5e1;
  background: #ffffff;
  border-radius: 6px;
  padding: 7px 9px;
}

.tabs .active-tab {
  background: #1f2937;
  color: #ffffff;
}

.diff-row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid #e2e8f0;
}
```

- [ ] **Step 5: Run UI tests and commit**

Run:

```bash
pnpm --filter @app/desktop test
git add apps/desktop
git commit -m "feat: add desktop workbench UI"
```

Expected: UI tests pass and a commit is created.

## Task 8: Claude SDK and CLI Runtime Adapters

**Files:**
- Modify: `apps/agent-sidecar/package.json`
- Modify: `apps/agent-sidecar/src/runtimes/ClaudeAgentSdkRuntime.ts`
- Modify: `apps/agent-sidecar/src/runtimes/ClaudeCliRuntime.ts`
- Create: `apps/agent-sidecar/src/runtimes/ClaudeCliRuntime.test.ts`

- [ ] **Step 1: Dispatch Runtime integration subagent**

Dispatch one subagent with this assignment:

```text
Own paths:
- apps/agent-sidecar/src/runtimes/**
- apps/agent-sidecar/package.json

Do not modify:
- packages/protocol/**
- apps/desktop/**
- src-tauri/**

Goal:
Implement runtime adapters behind AgentRuntime. ClaudeAgentSdkRuntime may start with a typed adapter shell if package installation or SDK auth is unavailable; ClaudeCliRuntime must parse recorded JSON-lines fixtures.
```

- [ ] **Step 2: Verify current Claude Agent SDK package name**

Run:

```bash
npm view @anthropic-ai/claude-agent-sdk version
```

Expected: Prints the latest package version. If the package name has changed, check official Claude Agent SDK documentation and update only `apps/agent-sidecar/package.json` and `ClaudeAgentSdkRuntime.ts` accordingly.

- [ ] **Step 3: Add SDK dependency**

Run:

```bash
pnpm --filter @app/agent-sidecar add @anthropic-ai/claude-agent-sdk@latest
```

Expected: `apps/agent-sidecar/package.json` contains `@anthropic-ai/claude-agent-sdk`.

- [ ] **Step 4: Write CLI fixture parser test**

Create `apps/agent-sidecar/src/runtimes/ClaudeCliRuntime.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { mapCliJsonLine } from "./ClaudeCliRuntime";

describe("mapCliJsonLine", () => {
  it("maps assistant text deltas into app events", () => {
    expect(
      mapCliJsonLine("run-1", JSON.stringify({ type: "assistant", text: "hello" }))
    ).toEqual({ type: "assistant.delta", runId: "run-1", text: "hello" });
  });

  it("maps unknown lines to no event", () => {
    expect(mapCliJsonLine("run-1", JSON.stringify({ type: "unknown" }))).toBeNull();
  });
});
```

- [ ] **Step 5: Implement CLI adapter parser**

Create `apps/agent-sidecar/src/runtimes/ClaudeCliRuntime.ts`:

```ts
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { AgentRuntime, AppAgentEvent, ContinueRunInput, PermissionDecision, RunId, StartRunInput } from "@workspace/protocol";

export function mapCliJsonLine(runId: RunId, line: string): AppAgentEvent | null {
  const parsed = JSON.parse(line) as { type?: string; text?: string };

  if (parsed.type === "assistant" && typeof parsed.text === "string") {
    return { type: "assistant.delta", runId, text: parsed.text };
  }

  return null;
}

export class ClaudeCliRuntime implements AgentRuntime {
  async *startRun(input: StartRunInput): AsyncIterable<AppAgentEvent> {
    const runId = `run-${Date.now()}`;
    yield { type: "run.started", runId, threadId: input.threadId, workspaceId: input.workspaceId };

    const child = spawn("claude", ["-p", "--output-format", "stream-json", input.prompt], {
      cwd: input.workspacePath,
      stdio: ["ignore", "pipe", "pipe"]
    });

    const lines = createInterface({ input: child.stdout });
    for await (const line of lines) {
      const event = mapCliJsonLine(runId, line);
      if (event) {
        yield event;
      }
    }

    yield { type: "run.completed", runId, result: { summary: "Claude CLI run completed.", changedFiles: 0 } };
  }

  async *continueRun(input: ContinueRunInput): AsyncIterable<AppAgentEvent> {
    yield { type: "assistant.delta", runId: input.runId, text: "CLI continuation is routed as a new prompt in the MVP." };
  }

  async cancelRun(_runId: RunId): Promise<void> {
    return;
  }

  async resolvePermission(_decision: PermissionDecision): Promise<void> {
    return;
  }
}
```

- [ ] **Step 6: Implement SDK adapter shell**

Create `apps/agent-sidecar/src/runtimes/ClaudeAgentSdkRuntime.ts`:

```ts
import type { AgentRuntime, AppAgentEvent, ContinueRunInput, PermissionDecision, RunId, StartRunInput } from "@workspace/protocol";

export class ClaudeAgentSdkRuntime implements AgentRuntime {
  async *startRun(input: StartRunInput): AsyncIterable<AppAgentEvent> {
    const runId = `run-${Date.now()}`;
    yield { type: "run.started", runId, threadId: input.threadId, workspaceId: input.workspaceId };

    const sdk = await import("@anthropic-ai/claude-agent-sdk");
    const query = sdk.query as (args: unknown) => AsyncIterable<unknown>;

    for await (const message of query({
      prompt: input.prompt,
      options: {
        cwd: input.workspacePath
      }
    })) {
      const text = extractText(message);
      if (text.length > 0) {
        yield { type: "assistant.delta", runId, text };
      }
    }

    yield { type: "run.completed", runId, result: { summary: "Claude Agent SDK run completed.", changedFiles: 0 } };
  }

  async *continueRun(input: ContinueRunInput): AsyncIterable<AppAgentEvent> {
    yield { type: "assistant.delta", runId: input.runId, text: `Continuing SDK run: ${input.prompt}` };
  }

  async cancelRun(_runId: RunId): Promise<void> {
    return;
  }

  async resolvePermission(_decision: PermissionDecision): Promise<void> {
    return;
  }
}

function extractText(message: unknown): string {
  if (typeof message === "object" && message !== null && "text" in message) {
    const value = (message as { text?: unknown }).text;
    return typeof value === "string" ? value : "";
  }
  return "";
}
```

- [ ] **Step 7: Run sidecar tests and commit**

Run:

```bash
pnpm --filter @app/agent-sidecar test
pnpm --filter @app/agent-sidecar typecheck
git add apps/agent-sidecar pnpm-lock.yaml
git commit -m "feat: add Claude runtime adapters"
```

Expected: Sidecar tests and typecheck pass and a commit is created.

## Task 9: Integration Verification and Smoke Flow

**Files:**
- Modify: `package.json`
- Create: `docs/development.md`

- [ ] **Step 1: Add development docs**

Create `docs/development.md`:

```md
# Development

## Commands

- `pnpm install` installs workspace dependencies.
- `pnpm typecheck` checks all TypeScript packages.
- `pnpm test` runs unit and component tests.
- `cargo check --manifest-path src-tauri/Cargo.toml` checks the Tauri shell.
- `pnpm dev` starts the Tauri desktop app.

## Runtime Modes

- `fake` uses deterministic local events and is the default for UI development.
- `claude-agent-sdk` uses the Claude Agent SDK TypeScript runtime.
- `claude-cli` uses the Claude CLI stream-json fallback.

## Multi-Agent Development Rule

After `packages/protocol` is committed, subagents work only in assigned paths. Contract changes must be routed through the main agent.
```

- [ ] **Step 2: Run full verification**

Run:

```bash
pnpm typecheck
pnpm test
cargo check --manifest-path src-tauri/Cargo.toml
```

Expected: All commands exit with code 0.

- [ ] **Step 3: Start dev app**

Run:

```bash
pnpm dev
```

Expected: Tauri starts the desktop window and shows the three-column workbench. The user can inspect the fake transcript, tool card, permission prompt, and diff panel.

- [ ] **Step 4: Commit verification docs**

Run:

```bash
git add package.json docs/development.md
git commit -m "docs: add development workflow"
```

Expected: A commit is created.

## Implementation Order and Subagent Coordination

1. Main agent completes Task 1 and Task 2.
2. Main agent freezes `packages/protocol`.
3. Main agent dispatches subagents for Tasks 3, 4, 5, 6, and 7.
4. Main agent reviews subagent diffs for path ownership and protocol compliance.
5. Main agent integrates and resolves conflicts.
6. Main agent dispatches Task 8 after the fake flow works.
7. Main agent performs Task 9 verification.

## Self-Review Checklist

- Spec coverage: This plan covers Tauri shell, React workbench, TypeScript sidecar, AgentRuntime adapters, protocol events, permission policy, diff summaries, event storage, subagent-driven implementation, and testing.
- Placeholder scan: The plan uses concrete files, commands, expected results, and code snippets. There are no placeholder tokens.
- Type consistency: `AppAgentEvent`, `AgentRuntime`, `StartRunInput`, `PermissionRequest`, `PermissionDecision`, and `DiffFileSummary` are defined in Task 2 and reused consistently in later tasks.
