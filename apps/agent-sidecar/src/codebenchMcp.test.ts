import { EventEmitter } from "node:events";

import { describe, expect, it, vi } from "vitest";

import type { SidecarEnvelope } from "@app/protocol";

import {
  CodebenchTaskStore,
  createCodebenchMcp,
  runVerification,
  type SpawnProcess,
} from "./codebenchMcp.js";

function spawnedProcess(): {
  process: SpawnProcess;
  stdout: EventEmitter;
  stderr: EventEmitter;
  close: (code: number | null, signal?: NodeJS.Signals | null) => void;
} {
  const process = new EventEmitter() as unknown as SpawnProcess & EventEmitter;
  const stdout = new EventEmitter();
  const stderr = new EventEmitter();
  process.stdout = stdout;
  process.stderr = stderr;
  process.kill = vi.fn(() => true);
  return {
    process,
    stdout,
    stderr,
    close: (code, signal = null) => process.emit("close", code, signal),
  };
}

describe("runVerification", () => {
  it("runs only an explicitly configured verification script in the supplied cwd", async () => {
    const child = spawnedProcess();
    const spawn = vi.fn(() => child.process);
    const resultPromise = runVerification({ unit: ["pnpm", "test", "--runInBand"] }, "unit", "/repo", { spawn });

    child.stdout.emit("data", "tests passed");
    child.close(0);

    await expect(resultPromise).resolves.toMatchObject({ exitCode: 0, stdout: "tests passed" });
    expect(spawn).toHaveBeenCalledWith("pnpm", ["test", "--runInBand"], {
      cwd: "/repo",
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
  });

  it("rejects an unknown verification ID before spawn is invoked", async () => {
    const spawn = vi.fn();

    await expect(runVerification({ unit: ["pnpm", "test"] }, "arbitrary-command", "/repo", { spawn }))
      .rejects.toThrow("Unknown verification script: arbitrary-command");

    expect(spawn).not.toHaveBeenCalled();
  });

  it("captures bounded diagnostic output when a verification process times out", async () => {
    vi.useFakeTimers();
    const child = spawnedProcess();
    const spawn = vi.fn(() => child.process);
    const resultPromise = runVerification({ unit: ["pnpm", "test"] }, "unit", "/repo", {
      spawn,
      timeoutMs: 25,
      outputLimit: 8,
    });

    child.stderr.emit("data", "diagnostic output that is too long");
    await vi.advanceTimersByTimeAsync(25);
    child.close(null, "SIGTERM");

    await expect(resultPromise).resolves.toMatchObject({
      timedOut: true,
      stderr: "diagn...",
      outputTruncated: true,
      signal: "SIGTERM",
    });
    expect(child.process.kill).toHaveBeenCalledWith("SIGTERM");
    vi.useRealTimers();
  });
});

describe("CodebenchTaskStore", () => {
  it("keeps task state local to its run and supports create, update, and complete", () => {
    const store = new CodebenchTaskStore();

    store.create("run-a", { taskId: "task-1", title: "Inspect" });
    store.update("run-a", { taskId: "task-1", description: "Inspect changed files" });
    const completed = store.complete("run-a", { taskId: "task-1" });

    expect(completed).toMatchObject({ taskId: "task-1", status: "completed", description: "Inspect changed files" });
    expect(store.list("run-b")).toEqual([]);
  });
});

describe("createCodebenchMcp", () => {
  it("starts with empty tasks when a run ID is reused in a new runtime", () => {
    const options = { runId: "reused", cwd: "/repo", emit: () => undefined };
    const first = createCodebenchMcp(options);
    first.handlers.createTask({ taskId: "task-1", title: "first" });
    const next = createCodebenchMcp(options);
    expect(() => next.handlers.completeTask({ taskId: "task-1" })).toThrow("Unknown task");
    expect(next.handlers.createTask({ taskId: "task-1", title: "next" })).toMatchObject({ title: "next" });
  });

  it("emits bounded lifecycle, tool-use, verification, and failure audit envelopes", async () => {
    const envelopes: SidecarEnvelope[] = [];
    const child = spawnedProcess();
    const runtime = createCodebenchMcp({
      runId: "run-1",
      cwd: "/repo",
      verificationScripts: { unit: ["pnpm", "test"] },
      spawn: vi.fn(() => child.process),
      emit: (envelope) => void envelopes.push(envelope),
    });

    await runtime.hooks.SessionStart?.[0]?.hooks[0]?.({
      hook_event_name: "SessionStart",
      session_id: "session-1",
      transcript_path: "/tmp/session.jsonl",
      cwd: "/repo",
      source: "startup",
    }, undefined, { signal: new AbortController().signal });
    await runtime.hooks.PreToolUse?.[0]?.hooks[0]?.({
      hook_event_name: "PreToolUse",
      session_id: "session-1",
      transcript_path: "/tmp/session.jsonl",
      cwd: "/repo",
      tool_name: "mcp__codebench__codebench_run_verification",
      tool_input: { scriptId: "unit" },
      tool_use_id: "tool-1",
    }, "tool-1", { signal: new AbortController().signal });

    const verification = runtime.handlers.runVerification({ scriptId: "unit" });
    child.close(0);
    await verification;
    await expect(runtime.handlers.runVerification({ scriptId: "unknown" }))
      .rejects.toThrow("Unknown verification script: unknown");

    await runtime.hooks.PostToolUseFailure?.[0]?.hooks[0]?.({
      hook_event_name: "PostToolUseFailure",
      session_id: "session-1",
      transcript_path: "/tmp/session.jsonl",
      cwd: "/repo",
      tool_name: "Read",
      tool_input: {},
      tool_use_id: "tool-2",
      error: "permission denied",
    }, "tool-2", { signal: new AbortController().signal });

    const payloads = envelopes
      .filter((envelope): envelope is Extract<SidecarEnvelope, { type: "event" }> => envelope.type === "event")
      .map((envelope) => envelope.event)
      .filter((event) => event.type === "sdk_message")
      .map((event) => event.payload);
    expect(payloads).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "lifecycle", hookEvent: "SessionStart" }),
      expect.objectContaining({ kind: "tool_usage", hookEvent: "PreToolUse", toolUseId: "tool-1" }),
      expect.objectContaining({ kind: "verification_result", scriptId: "unit", result: expect.objectContaining({ exitCode: 0 }) }),
      expect.objectContaining({ kind: "verification_result", scriptId: "unknown", error: "Unknown verification script: unknown" }),
      expect.objectContaining({ kind: "hook_failure", hookEvent: "PostToolUseFailure" }),
    ]));
  });
});
