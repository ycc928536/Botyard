import type { PermissionMode } from "@app/protocol";
import type {
  ClaudeAgentEvent,
  ClaudeApprovalDecision,
  ClaudeTurnRequest,
  JsonValue,
  RunControlAction,
  SidecarEnvelope
} from "@app/protocol";
import { asRecord, changedFilesFromValue } from "../utils/changedFiles";
import { redactSecrets } from "../utils/redaction";

export { changedFilesFromValue };

export type AgentSubmitRequest = ClaudeTurnRequest & {
  threadId: string;
};

export type AgentEvent = ClaudeAgentEvent & {
  scope?: string;
  worker?: string;
  /** This turn's actual token consumption, computed from the engine's raw usage; set just before the event reaches the transcript reducer. Absent/undefined means unknown, never a stand-in for 0. */
  turnTokens?: number;
  turnCostUsd?: number;
  /** A synthetic "result" carrying only turnTokens (e.g. a group run's aggregated usage) through the normal lastRun pipeline; must never add a transcript message of its own. */
  silent?: boolean;
};

export type AgentClient = {
  submit(request: AgentSubmitRequest): AsyncIterable<AgentEvent>;
  sendPrompt?(runId: string, prompt: string): Promise<string>;
  sendPromptToThread?(threadId: string, prompt: string): Promise<string | undefined>;
  control?(runId: string, action: RunControlAction, payload?: JsonValue): Promise<JsonValue | undefined>;
  inspect?(runId: string, request?: ClaudeTurnRequest): Promise<JsonValue | undefined>;
  /** Applies a permission mode to the thread's live runs; false when it has none. */
  setPermissionMode?(threadId: string, mode: PermissionMode): Promise<boolean>;
  rewindPreview?(runId: string, userMessageId: string): Promise<JsonValue | undefined>;
  rewindApply?(runId: string, userMessageId: string): Promise<JsonValue | undefined>;
  cancelRun?(runId: string): Promise<void>;
  /** Gets the engine ready in the background, so the next message starts sooner. Never fails. */
  prepare?(cwd: string): Promise<void>;
  /** Subscribes to post-turn Claude SDK `prompt_suggestion` events for inline ghost text. */
  onPromptSuggestion?(listener: (threadId: string, suggestion: string) => void): () => void;
  approve?(decision: ClaudeApprovalDecision): Promise<void>;
  cancel?(threadId?: string): Promise<void>;
};

export const SIDECAR_START_TIMEOUT_MESSAGE =
  "Claude Agent SDK sidecar 已启动，但 20 秒内没有收到任何事件。请检查模型 ID、API 地址、API Key 是否兼容 Claude Agent SDK。";

const SIDECAR_START_TIMEOUT_MS = 20_000;
const SIDECAR_IDLE_MS = 5 * 60_000;
const SIDECAR_SHUTDOWN_GRACE_MS = 5_000;
const SIDECAR_INTERRUPT_TIMEOUT_MS = 2_000;
const SIDECAR_CONTROL_TIMEOUT_MS = 10 * 60_000;
const SIDECAR_PROGRAM = "bin/agent-sidecar";

type QueueItem<T> =
  | { type: "value"; value: T }
  | { type: "end" }
  | { type: "throw"; error: unknown };

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function createAgentClient(): AgentClient {
  if (typeof window === "undefined" || !window.__TAURI_INTERNALS__) {
    return createUnavailableAgentClient();
  }

  return createTauriSidecarClient();
}

export function messageFromJsonValue(value: JsonValue | undefined, fallback: string): string {
  if (typeof value === "string") return value;
  const record = asRecord(value);
  if (record && typeof record.message === "string") return record.message;
  if (record && typeof record.command === "string") return record.command;
  return fallback;
}

type SidecarChild = { write(data: string): Promise<void>; kill(): Promise<void> };
type SidecarCommand = {
  stdout: { on(event: "data", callback: (chunk: string) => void): void };
  stderr: { on(event: "data", callback: (chunk: string) => void): void };
  on(event: "error", callback: (message: string) => void): void;
  on(event: "close", callback: (event: { code?: number | null; signal?: string | null }) => void): void;
  spawn(): Promise<SidecarChild>;
};
type SidecarCommandFactory = (program: string, args: string[], spawnOptions: { cwd?: string; env: Record<string, string> }) => SidecarCommand;

type Deferred<T> = {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
};

type RunStream = {
  threadId: string;
  queue: ReturnType<typeof createAsyncQueue<AgentEvent>>;
  timeoutId: ReturnType<typeof setTimeout>;
  pendingTurns: number;
};

type PendingControl = {
  runId: string;
  action: RunControlAction;
  deferred: Deferred<JsonValue | undefined>;
  timeoutId?: ReturnType<typeof setTimeout>;
};

/** Enough of stderr to explain a crash, without flooding the conversation. */
const STDERR_TAIL_LIMIT = 2_000;

type SidecarConnection = {
  stderrTail: string;
  child?: SidecarChild;
  parser: ReturnType<typeof createSidecarEnvelopeParser>;
  closed: boolean;
  writes: number;
  idleTimer?: ReturnType<typeof setTimeout>;
  shutdownTimer?: ReturnType<typeof setTimeout>;
};

/** An app opened from the Dock only gets the system PATH; the Rust side knows where tools usually are. */
async function tauriSearchPath(): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("tool_search_path");
}

export function createTauriSidecarClient(
  commandFactory?: SidecarCommandFactory,
  searchPath = commandFactory ? undefined : tauriSearchPath,
): AgentClient {
  let connection: SidecarConnection | undefined;
  let connecting: Promise<SidecarConnection> | undefined;
  let activeRunId: string | undefined;
  const streams = new Map<string, RunStream>();
  const recentRunThreads = new Map<string, string>();
  const recentRunThreadTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const promptSuggestionListeners = new Set<(threadId: string, suggestion: string) => void>();
  const pendingControls = new Map<string, PendingControl>();
  const approvalRuns = new Map<string, string>();

  const sendBestEffortInterrupt = (runId: string) => {
    const currentConnection = connection;
    if (!currentConnection?.child || currentConnection.closed) return;
    const payload = JSON.stringify({
      type: "control",
      runId,
      requestId: `interrupt-${runId}`,
      action: "interrupt"
    });
    void currentConnection.child.write(`${payload}\n`).catch(() => undefined);
  };

  function scheduleIdleShutdown(current = connection) {
    if (!current || current !== connection || current.closed || current.writes || streams.size || pendingControls.size) return;
    clearTimeout(current.idleTimer);
    current.idleTimer = setTimeout(() => {
      const child = current.child;
      if (!child || current !== connection || current.closed || current.writes || streams.size || pendingControls.size) return;
      // Retire synchronously before writing. A new submit must never reuse a draining process.
      current.closed = true;
      connection = undefined;
      current.shutdownTimer = setTimeout(() => {
        void child.kill().catch(() => undefined);
      }, SIDECAR_SHUTDOWN_GRACE_MS);
      // The watchdog also covers failed and stalled writes.
      void child.write('{"type":"shutdown"}\n').catch(() => undefined);
    }, SIDECAR_IDLE_MS);
  }

  const write = async (command: object) => {
    const currentConnection = await ensureConnection();
    if (!currentConnection.child || currentConnection.closed) {
      throw new Error("Sidecar connection is not available");
    }
    currentConnection.writes++;
    try {
      await currentConnection.child.write(`${JSON.stringify(command)}\n`);
    } finally {
      currentConnection.writes--;
      scheduleIdleShutdown(currentConnection);
    }
  };

  const completeRun = (runId: string, error?: unknown) => {
    const stream = streams.get(runId);
    if (!stream) return;
    recentRunThreads.set(runId, stream.threadId);
    const existingTimer = recentRunThreadTimers.get(runId);
    if (existingTimer) clearTimeout(existingTimer);
    const cleanupTimer = setTimeout(() => {
      recentRunThreads.delete(runId);
      recentRunThreadTimers.delete(runId);
    }, 30_000);
    (cleanupTimer as { unref?: () => void }).unref?.();
    recentRunThreadTimers.set(runId, cleanupTimer);
    streams.delete(runId);
    scheduleIdleShutdown();
    clearTimeout(stream.timeoutId);
    for (const [approvalId, approvalRunId] of approvalRuns) {
      if (approvalRunId === runId) approvalRuns.delete(approvalId);
    }
    if (activeRunId === runId) activeRunId = undefined;
    if (error === undefined) {
      stream.queue.close();
    } else {
      stream.queue.fail(error);
    }
  };

  const failConnection = (currentConnection: SidecarConnection, error: unknown) => {
    if (currentConnection.closed) return;
    clearTimeout(currentConnection.idleTimer);
    currentConnection.closed = true;
    currentConnection.parser.flush();
    if (connection === currentConnection) connection = undefined;
    for (const runId of [...streams.keys()]) completeRun(runId, error);
    for (const timer of recentRunThreadTimers.values()) clearTimeout(timer);
    recentRunThreadTimers.clear();
    recentRunThreads.clear();
    for (const [requestId, pending] of pendingControls) {
      if (pending.timeoutId) clearTimeout(pending.timeoutId);
      pendingControls.delete(requestId);
      pending.deferred.reject(error);
    }
  };

  const routeEnvelope = (envelope: SidecarEnvelope) => {
    if (envelope.type === "event") {
      if (envelope.event.type === "sdk_message" && envelope.event.messageType === "prompt_suggestion") {
        const payload = asRecord(envelope.event.payload);
        const suggestion = typeof payload?.suggestion === "string" ? payload.suggestion.trim() : "";
        const threadId = streams.get(envelope.runId)?.threadId ?? recentRunThreads.get(envelope.runId);
        if (suggestion && threadId) {
          for (const listener of promptSuggestionListeners) listener(threadId, suggestion);
        }
        return;
      }
      const stream = streams.get(envelope.runId);
      if (!stream) return;
      clearTimeout(stream.timeoutId);
      if (envelope.event.type === "approval_request") {
        approvalRuns.set(envelope.event.approvalId, envelope.runId);
      }
      stream.queue.push(envelope.event);
      if (envelope.event.type === "error") {
        completeRun(envelope.runId);
      } else if (envelope.event.type === "result") {
        stream.pendingTurns = Math.max(0, stream.pendingTurns - 1);
        if (stream.pendingTurns === 0) completeRun(envelope.runId);
      }
      return;
    }

    const pending = pendingControls.get(envelope.requestId);
    if (!pending || pending.runId !== envelope.runId || pending.action !== envelope.action) return;
    if (pending.timeoutId) clearTimeout(pending.timeoutId);
    pendingControls.delete(envelope.requestId);
    scheduleIdleShutdown();
    if (envelope.type === "control_result") {
      pending.deferred.resolve(envelope.result);
    } else {
      pending.deferred.reject(new Error(envelope.message));
    }
  };

  async function ensureConnection(): Promise<SidecarConnection> {
    if (connection && !connection.closed) {
      clearTimeout(connection.idleTimer);
      return connection;
    }
    if (connecting) return connecting;

    const starting = (async () => {
      const toolPath = searchPath ? await searchPath().catch(() => undefined) : undefined;
      const options = sidecarCommandOptions(undefined, toolPath);
      const command = commandFactory
        ? commandFactory(options.program, options.args, options.spawnOptions)
        : await createSidecarCommand(options.program, options.args, options.spawnOptions);
      const currentConnection = {} as SidecarConnection;
      currentConnection.closed = false;
      currentConnection.writes = 0;
      currentConnection.stderrTail = "";
      currentConnection.parser = createSidecarEnvelopeParser((envelope) => routeEnvelope(envelope));
      command.stdout.on("data", (chunk) => {
        if (!currentConnection.closed) currentConnection.parser.push(chunk);
      });
      // stderr also carries harmless SDK and Node warnings, so it never fails a run by itself.
      // Real failures arrive as protocol errors or a process exit, which quotes this tail.
      command.stderr.on("data", (chunk) => {
        currentConnection.stderrTail = (currentConnection.stderrTail + chunk).slice(-STDERR_TAIL_LIMIT * 2);
      });
      command.on("error", (message) => {
        failConnection(currentConnection, new Error(unknownErrorMessage(message, "Sidecar command failed")));
      });
      command.on("close", ({ code, signal }) => {
        clearTimeout(currentConnection.shutdownTimer);
        const suffix = `${code !== 0 ? ` with code ${code ?? "null"}` : ""}${signal ? ` and signal ${signal}` : ""}`;
        // Redact before cutting, so a secret cannot lose the prefix that identifies it.
        const detail = suffix ? redactSecrets(currentConnection.stderrTail).trim().slice(-STDERR_TAIL_LIMIT) : "";
        failConnection(currentConnection, new Error(`Sidecar exited${suffix}${detail ? `\n${detail}` : ""}`));
      });

      try {
        currentConnection.child = await command.spawn();
        if (currentConnection.closed) {
          await currentConnection.child.kill();
          throw new Error("Sidecar exited before it was ready");
        }
        connection = currentConnection;
        return currentConnection;
      } catch (error) {
        failConnection(currentConnection, error);
        throw error;
      }
    })();
    connecting = starting;
    try {
      return await starting;
    } finally {
      if (connecting === starting) connecting = undefined;
    }
  }

  const requestControl = async (runId: string, action: RunControlAction, payload?: JsonValue): Promise<{
    requestId: string;
    promise: Promise<JsonValue | undefined>;
  }> => {
    const currentConnection = await ensureConnection();
    if (!currentConnection.child || currentConnection.closed) throw new Error("Sidecar connection is not available");
    const requestId = crypto.randomUUID();
    const deferred = createDeferred<JsonValue | undefined>();
    const timeoutId = setTimeout(() => {
      const stale = pendingControls.get(requestId);
      if (!stale) return;
      pendingControls.delete(requestId);
      scheduleIdleShutdown();
      stale.deferred.reject(new Error(`Sidecar control request timed out: ${action}`));
    }, SIDECAR_CONTROL_TIMEOUT_MS);
    (timeoutId as { unref?: () => void }).unref?.();
    pendingControls.set(requestId, { runId, action, deferred, timeoutId });
    // A close or error can arrive before the write promise resolves.
    void deferred.promise.catch(() => undefined);
    currentConnection.writes++;
    try {
      await currentConnection.child.write(`${JSON.stringify({ type: "control", runId, requestId, action, ...(payload === undefined ? {} : { payload }) })}\n`);
    } catch (error) {
      clearTimeout(timeoutId);
      pendingControls.delete(requestId);
      throw error;
    } finally {
      currentConnection.writes--;
      scheduleIdleShutdown(currentConnection);
    }
    return { requestId, promise: deferred.promise };
  };

  const cancelRun = async (runId: string) => {
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      const control = await requestControl(runId, "interrupt");
      const completed = await Promise.race([
        control.promise.then(() => true, () => true),
        new Promise<boolean>((resolve) => {
          timeoutId = setTimeout(() => resolve(false), SIDECAR_INTERRUPT_TIMEOUT_MS);
        })
      ]);
      if (completed) return;

      const pending = pendingControls.get(control.requestId);
      if (pending) {
        if (pending.timeoutId) clearTimeout(pending.timeoutId);
        pendingControls.delete(control.requestId);
        pending.deferred.reject(new Error("Sidecar interrupt timed out"));
      }
      const currentConnection = connection;
      if (currentConnection?.child && !currentConnection.closed) {
        await currentConnection.child.kill();
      }
    } finally {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
      completeRun(runId);
    }
  };

  return {
    async sendPrompt(runId, prompt) {
      const userMessageId = crypto.randomUUID();
      const stream = streams.get(runId);
      if (stream) stream.pendingTurns += 1;
      try {
        await write({ type: "prompt", runId, prompt, userMessageId });
      } catch (error) {
        if (stream) stream.pendingTurns = Math.max(0, stream.pendingTurns - 1);
        throw error;
      }
      return userMessageId;
    },
    async sendPromptToThread(threadId, prompt) {
      const entry = [...streams].find(([, stream]) => stream.threadId === threadId);
      if (!entry) return undefined;
      const [runId, stream] = entry;
      const userMessageId = crypto.randomUUID();
      stream.pendingTurns += 1;
      try {
        await write({ type: "prompt", runId, prompt, userMessageId });
      } catch (error) {
        stream.pendingTurns = Math.max(0, stream.pendingTurns - 1);
        throw error;
      }
      return userMessageId;
    },
    async control(runId, action, payload) {
      return (await requestControl(runId, action, payload)).promise;
    },
    async inspect(runId, request) {
      return (await requestControl(runId, "inspect", request ? { request } : undefined)).promise;
    },
    async setPermissionMode(threadId, mode) {
      const runIds = [...streams].filter(([, stream]) => stream.threadId === threadId).map(([id]) => id);
      await Promise.all(runIds.map(async id => (await requestControl(id, "set_permission_mode", { mode })).promise));
      return runIds.length > 0;
    },
    async rewindPreview(runId, userMessageId) {
      return (await requestControl(runId, "rewind_preview", { userMessageId })).promise;
    },
    async rewindApply(runId, userMessageId) {
      return (await requestControl(runId, "rewind_apply", { userMessageId })).promise;
    },
    cancelRun,
    onPromptSuggestion(listener) {
      promptSuggestionListeners.add(listener);
      return () => { promptSuggestionListeners.delete(listener); };
    },
    async approve(decision) {
      const runId = approvalRuns.get(decision.approvalId) ?? activeRunId;
      if (!runId) return;
      await write({ ...decision, runId });
      approvalRuns.delete(decision.approvalId);
    },
    async cancel(threadId) {
      if (threadId) {
        await Promise.all([...streams].filter(([, stream]) => stream.threadId === threadId).map(([id]) => cancelRun(id)));
      } else if (activeRunId) await cancelRun(activeRunId);
    },
    async *submit(request) {
      const runId = crypto.randomUUID();
      const userMessageId = crypto.randomUUID();
      const stream = createAsyncQueue<AgentEvent>();
      const timeoutId = setTimeout(() => {
        if (!streams.has(runId)) return;
        sendBestEffortInterrupt(runId);
        stream.push({ type: "error", message: SIDECAR_START_TIMEOUT_MESSAGE });
        completeRun(runId);
      }, SIDECAR_START_TIMEOUT_MS);
      streams.set(runId, { threadId: request.threadId, queue: stream, timeoutId, pendingTurns: 1 });
      activeRunId = runId;
      try {
        await write({ type: "start", runId, request: toTurnRequest(request), userMessageId });
        yield* stream;
      } catch (error) {
        completeRun(runId);
        throw error;
      } finally {
        if (streams.has(runId)) sendBestEffortInterrupt(runId);
        completeRun(runId);
      }
    }
  };
}

async function createSidecarCommand(
  program: string,
  args: string[],
  spawnOptions: { cwd?: string; env: Record<string, string> }
): Promise<SidecarCommand> {
  const { Command } = await import("@tauri-apps/plugin-shell");
  return Command.sidecar(program, args, spawnOptions);
}

export function sidecarCommandOptions(_request?: AgentSubmitRequest, toolPath?: string): {
  program: string;
  args: string[];
  spawnOptions: { cwd?: string; env: Record<string, string> };
} {
  return {
    program: SIDECAR_PROGRAM,
    args: [],
    spawnOptions: {
      env: toolPath ? { PATH: toolPath } : {}
    }
  };
}

function createUnavailableAgentClient(): AgentClient {
  return {
    async approve() {
      return undefined;
    },
    async cancel() {
      return undefined;
    },
    async *submit() {
      yield {
        type: "error",
        message: "需要在 Tauri 桌面端运行，浏览器预览不会连接 Claude Agent SDK sidecar。"
      };
    }
  };
}

function createLineParser<T>(parseLine: (line: string) => T | undefined, onValue: (value: T) => void) {
  let buffer = "";

  const drain = (final = false) => {
    const lines = buffer.split("\n");
    const completeLines = final ? lines : lines.slice(0, -1);
    buffer = final ? "" : lines.at(-1) ?? "";
    for (const line of completeLines) {
      const value = parseLine(line);
      if (value !== undefined) onValue(value);
    }
  };

  return {
    push(chunk: string) {
      buffer += chunk;
      drain();
    },
    flush() {
      drain(true);
    }
  };
}

export function createSidecarEnvelopeParser(onEnvelope: (envelope: SidecarEnvelope) => void) {
  return createLineParser(parseSidecarEnvelopeLine, onEnvelope);
}

function parseSidecarEnvelopeLine(line: string): SidecarEnvelope | undefined {
  const trimmed = line.trim();
  if (!trimmed) return undefined;
  try {
    const value = JSON.parse(trimmed) as SidecarEnvelope;
    if (value && typeof value === "object" && (value.type === "event" || value.type === "control_result" || value.type === "control_error")) {
      return value;
    }
  } catch {
    // The persistent connection remains usable after a malformed output line.
  }
  return undefined;
}

export function unknownErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === "string" && error.trim()) return error;
  const record = typeof error === "object" && error !== null ? error as { message?: unknown } : undefined;
  if (typeof record?.message === "string" && record.message.trim()) return record.message;
  if (error !== undefined && error !== null) {
    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }
  return fallback;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function createAsyncQueue<T>(): AsyncIterable<T> & {
  push(value: T): void;
  close(): void;
  fail(error: unknown): void;
} {
  const items: QueueItem<T>[] = [];
  const resolvers: Array<(item: QueueItem<T>) => void> = [];

  function emit(item: QueueItem<T>) {
    const resolve = resolvers.shift();
    if (resolve) {
      resolve(item);
    } else {
      items.push(item);
    }
  }

  return {
    push(value) {
      emit({ type: "value", value });
    },
    close() {
      emit({ type: "end" });
    },
    fail(error) {
      emit({ type: "throw", error });
    },
    async *[Symbol.asyncIterator]() {
      while (true) {
        const item = items.shift() ?? await new Promise<QueueItem<T>>((resolve) => resolvers.push(resolve));
        if (item.type === "value") {
          yield item.value;
        } else if (item.type === "throw") {
          throw item.error;
        } else {
          return;
        }
      }
    }
  };
}

function toTurnRequest(request: AgentSubmitRequest): ClaudeTurnRequest {
  return {
    ...request,
    id: request.id ?? request.threadId,
    prompt: request.prompt
  };
}
