import { spawn as nodeSpawn } from "node:child_process";

import type { JsonValue, SidecarEnvelope } from "@app/protocol";
import {
  createSdkMcpServer,
  tool,
  type HookCallbackMatcher,
  type HookEvent,
  type HookJSONOutput,
} from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod/v4";

const DEFAULT_TIMEOUT_MS = 2 * 60 * 1000;
const DEFAULT_OUTPUT_LIMIT = 16_000;

export type VerificationScripts = Record<string, readonly [string, ...string[]]>;

type ProcessOutput = {
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  outputTruncated: boolean;
  error?: string;
};

type CodebenchToolResult = {
  content: [{ type: "text"; text: string }];
};

type StreamLike = {
  on(event: "data", listener: (chunk: unknown) => void): unknown;
};

export type SpawnProcess = {
  stdout: StreamLike | null;
  stderr: StreamLike | null;
  on(event: "close", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  kill(signal?: NodeJS.Signals): boolean;
};

export type SpawnFunction = (
  command: string,
  args: readonly string[],
  options: { cwd: string; shell: false; stdio: ["ignore", "pipe", "pipe"] },
) => SpawnProcess;

export type CodebenchTask = {
  taskId: string;
  title: string;
  description?: string;
  status: "open" | "completed";
};

export class CodebenchTaskStore {
  private readonly tasksByRun = new Map<string, Map<string, CodebenchTask>>();

  create(runId: string, input: Omit<CodebenchTask, "status">): CodebenchTask {
    const tasks = this.tasksFor(runId);
    if (tasks.has(input.taskId)) {
      throw new Error(`Task already exists: ${input.taskId}`);
    }
    const task: CodebenchTask = { ...input, status: "open" };
    tasks.set(task.taskId, task);
    return task;
  }

  update(runId: string, input: { taskId: string; title?: string; description?: string }): CodebenchTask {
    const task = this.require(runId, input.taskId);
    if (task.status === "completed") {
      throw new Error(`Task is already completed: ${input.taskId}`);
    }
    const next = {
      ...task,
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.description === undefined ? {} : { description: input.description }),
    };
    this.tasksFor(runId).set(input.taskId, next);
    return next;
  }

  complete(runId: string, input: { taskId: string }): CodebenchTask {
    const task = this.require(runId, input.taskId);
    const next: CodebenchTask = { ...task, status: "completed" };
    this.tasksFor(runId).set(input.taskId, next);
    return next;
  }

  list(runId: string): CodebenchTask[] {
    return Array.from(this.tasksByRun.get(runId)?.values() ?? []);
  }

  private tasksFor(runId: string): Map<string, CodebenchTask> {
    let tasks = this.tasksByRun.get(runId);
    if (!tasks) {
      tasks = new Map();
      this.tasksByRun.set(runId, tasks);
    }
    return tasks;
  }

  private require(runId: string, taskId: string): CodebenchTask {
    const task = this.tasksByRun.get(runId)?.get(taskId);
    if (!task) {
      throw new Error(`Unknown task: ${taskId}`);
    }
    return task;
  }
}

export type CodebenchMcpOptions = {
  runId: string;
  cwd: string;
  verificationScripts?: VerificationScripts;
  taskStore?: CodebenchTaskStore;
  emit: (envelope: SidecarEnvelope) => void | Promise<void>;
  spawn?: SpawnFunction;
  timeoutMs?: number;
  outputLimit?: number;
};

export type CodebenchMcpRuntime = {
  mcpServer: ReturnType<typeof createSdkMcpServer>;
  hooks: Partial<Record<HookEvent, HookCallbackMatcher[]>>;
  handlers: {
    gitStatus(): Promise<ProcessOutput>;
    gitDiff(): Promise<ProcessOutput>;
    runVerification(input: { scriptId: string }): Promise<ProcessOutput>;
    createTask(input: Omit<CodebenchTask, "status">): CodebenchTask;
    updateTask(input: { taskId: string; title?: string; description?: string }): CodebenchTask;
    completeTask(input: { taskId: string }): CodebenchTask;
  };
};

export function createCodebenchMcp(options: CodebenchMcpOptions): CodebenchMcpRuntime {
  const taskStore = options.taskStore ?? new CodebenchTaskStore();
  const processOptions = {
    spawn: options.spawn,
    timeoutMs: options.timeoutMs,
    outputLimit: options.outputLimit,
  };
  const handlers = {
    gitStatus: () => runCommand("git", ["status", "--short", "--branch"], options.cwd, processOptions),
    gitDiff: () => runCommand("git", ["diff", "--no-ext-diff"], options.cwd, processOptions),
    runVerification: async ({ scriptId }: { scriptId: string }) => {
      try {
        const result = await runVerification(options.verificationScripts ?? {}, scriptId, options.cwd, processOptions);
        await emitAudit(options, { kind: "verification_result", scriptId, result });
        return result;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await emitAudit(options, { kind: "verification_result", scriptId, error: message });
        throw error;
      }
    },
    createTask: (input: Omit<CodebenchTask, "status">) => taskStore.create(options.runId, input),
    updateTask: (input: { taskId: string; title?: string; description?: string }) => taskStore.update(options.runId, input),
    completeTask: (input: { taskId: string }) => taskStore.complete(options.runId, input),
  };

  const mcpServer = createSdkMcpServer({
    name: "codebench",
    version: "1.0.0",
    tools: [
      tool("codebench_git_status", "Read the Git status for this run's workspace.", {}, async () => toolResult(await handlers.gitStatus())),
      tool("codebench_git_diff", "Read the Git diff for this run's workspace.", {}, async () => toolResult(await handlers.gitDiff())),
      tool("codebench_run_verification", "Run one configured verification script by ID.", {
        scriptId: z.string().min(1).max(128),
      }, async (input) => toolResult(await handlers.runVerification(input))),
      tool("codebench_task_create", "Create a task in this run's local task state.", {
        taskId: z.string().min(1).max(128),
        title: z.string().min(1).max(512),
        description: z.string().max(4_000).optional(),
      }, async (input) => toolResult(handlers.createTask(input))),
      tool("codebench_task_update", "Update an open task in this run's local task state.", {
        taskId: z.string().min(1).max(128),
        title: z.string().min(1).max(512).optional(),
        description: z.string().max(4_000).optional(),
      }, async (input) => toolResult(handlers.updateTask(input))),
      tool("codebench_task_complete", "Mark a task completed in this run's local task state.", {
        taskId: z.string().min(1).max(128),
      }, async (input) => toolResult(handlers.completeTask(input))),
    ],
  });

  return { mcpServer, handlers, hooks: createAuditHooks(options) };
}

export async function runVerification(
  scripts: VerificationScripts,
  scriptId: string,
  cwd: string,
  options: Pick<CodebenchMcpOptions, "spawn" | "timeoutMs" | "outputLimit"> = {},
): Promise<ProcessOutput> {
  const argv = scripts[scriptId];
  if (!argv) {
    throw new Error(`Unknown verification script: ${scriptId}`);
  }
  const [command, ...args] = argv;
  return runCommand(command, args, cwd, options);
}

function runCommand(
  command: string,
  args: readonly string[],
  cwd: string,
  options: Pick<CodebenchMcpOptions, "spawn" | "timeoutMs" | "outputLimit">,
): Promise<ProcessOutput> {
  const useDefaultSpawn = !options.spawn;
  const spawn = options.spawn ?? (nodeSpawn as unknown as SpawnFunction);
  const outputLimit = options.outputLimit ?? DEFAULT_OUTPUT_LIMIT;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return new Promise((resolve) => {
    let child: SpawnProcess & { pid?: number };
    const detached = useDefaultSpawn && process.platform !== "win32";
    try {
      child = spawn(command, args, {
        cwd,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
        ...(detached ? { detached: true } : {}),
      } as Parameters<SpawnFunction>[2]);
    } catch (error) {
      resolve({ ...processFailure(error), stdout: "", stderr: "", timedOut: false, outputTruncated: false });
      return;
    }

    let stdout = "";
    let stderr = "";
    let outputTruncated = false;
    let timedOut = false;
    let settled = false;
    let killEscalation: ReturnType<typeof setTimeout> | undefined;
    const finish = (result: Omit<ProcessOutput, "stdout" | "stderr" | "timedOut" | "outputTruncated">) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (killEscalation) clearTimeout(killEscalation);
      const completed: ProcessOutput = { ...result, stdout, stderr, timedOut, outputTruncated };
      resolve(completed);
    };
    const append = (current: string, chunk: unknown): string => {
      const text = typeof chunk === "string" ? chunk : Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
      const merged = current + text;
      if (merged.length <= outputLimit) return merged;
      outputTruncated = true;
      return truncate(merged, outputLimit);
    };
    const terminate = (signal: NodeJS.Signals) => {
      if (detached && typeof child.pid === "number" && child.pid > 0) {
        try {
          process.kill(-child.pid, signal);
          return;
        } catch {
          // Fall back to signaling the direct child.
        }
      }
      child.kill(signal);
    };
    const timeout = setTimeout(() => {
      timedOut = true;
      terminate("SIGTERM");
      killEscalation = setTimeout(() => terminate("SIGKILL"), 1_500);
      (killEscalation as { unref?: () => void }).unref?.();
    }, timeoutMs);

    child.stdout?.on("data", (chunk) => { stdout = append(stdout, chunk); });
    child.stderr?.on("data", (chunk) => { stderr = append(stderr, chunk); });
    child.on("error", (error) => finish(processFailure(error)));
    child.on("close", (exitCode, signal) => finish({ exitCode, signal }));
  });
}

function processFailure(error: unknown): Omit<ProcessOutput, "stdout" | "stderr" | "timedOut" | "outputTruncated"> {
  return {
    exitCode: null,
    signal: null,
    error: error instanceof Error ? error.message : String(error),
  };
}

function toolResult(value: unknown): CodebenchToolResult {
  const safe = toBoundedJson(value);
  return {
    content: [{ type: "text", text: JSON.stringify(safe) }],
  };
}

function createAuditHooks(options: CodebenchMcpOptions): Partial<Record<HookEvent, HookCallbackMatcher[]>> {
  const audit = (kind: "lifecycle" | "tool_usage" | "hook_failure", hookEvent: HookEvent) => [{
    hooks: [async (input: unknown, toolUseId: string | undefined) => {
      await emitAudit(options, toBoundedJson({
        kind,
        hookEvent,
        toolUseId,
        input: toBoundedJson(input),
      }));
      return { continue: true } as HookJSONOutput;
    }],
  }];
  return {
    SessionStart: audit("lifecycle", "SessionStart"),
    SessionEnd: audit("lifecycle", "SessionEnd"),
    PreToolUse: audit("tool_usage", "PreToolUse"),
    PostToolUse: audit("tool_usage", "PostToolUse"),
    PostToolUseFailure: audit("hook_failure", "PostToolUseFailure"),
  };
}

async function emitAudit(options: CodebenchMcpOptions, payload: JsonValue): Promise<void> {
  try {
    await options.emit({
      type: "event",
      runId: options.runId,
      event: { type: "sdk_message", messageType: "codebench_audit", payload: toBoundedJson(payload) },
    });
  } catch {
    // Audit delivery must not turn an SDK hook or tool result into a terminal run error.
  }
}

function toBoundedJson(value: unknown): JsonValue {
  let serialized: string;
  try {
    const seen = new WeakSet<object>();
    serialized = JSON.stringify(value, (_key, current) => {
      if (typeof current === "bigint") return current.toString();
      if (typeof current === "function" || typeof current === "symbol") return String(current);
      if (typeof current === "object" && current !== null) {
        if (seen.has(current)) return "[Circular]";
        seen.add(current);
      }
      return current;
    });
  } catch (error) {
    return { serializationError: error instanceof Error ? error.message : String(error) };
  }
  if (serialized === undefined) return null;
  if (serialized.length > DEFAULT_OUTPUT_LIMIT) {
    return { truncated: true, preview: truncate(serialized, DEFAULT_OUTPUT_LIMIT) };
  }
  return JSON.parse(serialized) as JsonValue;
}

function truncate(value: string, limit: number): string {
  if (value.length <= limit) return value;
  if (limit <= 3) return value.slice(0, Math.max(limit, 0));
  return `${value.slice(0, limit - 3)}...`;
}
