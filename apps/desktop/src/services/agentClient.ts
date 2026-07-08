import type { ClaudeAgentEvent, ClaudeApprovalDecision, ClaudeTurnRequest, JsonValue } from "@app/protocol";
import type { ChangedFile } from "../types/app";

export type AgentSubmitRequest = ClaudeTurnRequest & {
  threadId: string;
};

export type AgentEvent = ClaudeAgentEvent;

export type AgentClient = {
  submit(request: AgentSubmitRequest): AsyncIterable<AgentEvent>;
  approve?(decision: ClaudeApprovalDecision): Promise<void>;
  cancel?(): Promise<void>;
};

export const SIDECAR_START_TIMEOUT_MESSAGE =
  "Claude Agent SDK sidecar 已启动，但 20 秒内没有收到任何事件。请检查模型 ID、API 地址、API Key 是否兼容 Claude Agent SDK。";

const SIDECAR_START_TIMEOUT_MS = 20_000;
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

export function changedFilesFromValue(value: JsonValue | undefined): ChangedFile[] {
  const record = asRecord(value);
  const files = record ? record.changedFiles : undefined;
  if (!Array.isArray(files)) return [];

  return files.flatMap((file) => {
    const fileRecord = asRecord(file);
    if (!fileRecord || typeof fileRecord.path !== "string") return [];
    return [{
      path: fileRecord.path,
      plus: typeof fileRecord.plus === "number" ? fileRecord.plus : 0,
      minus: typeof fileRecord.minus === "number" ? fileRecord.minus : 0,
      ...(isChangedFileStatus(fileRecord.status) ? { status: fileRecord.status } : {})
    }];
  });
}

function isChangedFileStatus(value: unknown): value is ChangedFile["status"] {
  return value === "unstaged" || value === "staged" || value === "mixed" || value === "untracked";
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

export function createTauriSidecarClient(commandFactory?: SidecarCommandFactory): AgentClient {
  let activeChild: { write(data: string): Promise<void>; kill(): Promise<void> } | undefined;
  return {
    async approve(decision) {
      await activeChild?.write(`${JSON.stringify(decision)}\n`);
    },
    async cancel() {
      await activeChild?.kill();
      activeChild = undefined;
    },
    async *submit(request) {
      const commandOptions = sidecarCommandOptions(request);
      const command = commandFactory
        ? commandFactory(commandOptions.program, commandOptions.args, commandOptions.spawnOptions)
        : await createSidecarCommand(commandOptions.program, commandOptions.args, commandOptions.spawnOptions);
      const stream = createAsyncQueue<AgentEvent>();
      const parser = createNdjsonParser((event) => stream.push(event));
      let hasReceivedEvent = false;
      let isClosed = false;
      let child: { write(data: string): Promise<void>; kill(): Promise<void> } | undefined;
      const markEvent = () => {
        hasReceivedEvent = true;
      };
      const timeoutId = window.setTimeout(() => {
        if (hasReceivedEvent || isClosed) return;
        stream.push({ type: "error", message: SIDECAR_START_TIMEOUT_MESSAGE });
        void child?.kill();
      }, SIDECAR_START_TIMEOUT_MS);

      command.stdout.on("data", (chunk) => {
        const beforeEvent = hasReceivedEvent;
        parser.push(chunk);
        if (!beforeEvent && chunk.trim()) markEvent();
      });
      command.stderr.on("data", (chunk) => {
        const message = chunk.trim();
        if (message) stream.push({ type: "error", message });
      });
      command.on("error", (message) => {
        markEvent();
        stream.push({ type: "error", message: unknownErrorMessage(message, "Sidecar command failed") });
        stream.close();
      });
      command.on("close", ({ code, signal }) => {
        isClosed = true;
        if (activeChild === child) {
          activeChild = undefined;
        }
        window.clearTimeout(timeoutId);
        parser.flush();
        if (code !== 0) {
          stream.push({ type: "error", message: `Sidecar exited with code ${code ?? "null"}${signal ? ` and signal ${signal}` : ""}` });
        }
        stream.close();
      });

      child = await command.spawn();
      activeChild = child;

      yield* stream;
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

export function sidecarCommandOptions(_request: AgentSubmitRequest): {
  program: string;
  args: string[];
  spawnOptions: { cwd?: string; env: Record<string, string> };
} {
  return {
    program: SIDECAR_PROGRAM,
    args: [],
    spawnOptions: {
      env: {
        CLAUDE_DESKTOP_TURN_REQUEST: JSON.stringify(toTurnRequest(_request))
      }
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

export function parseAgentEventLine(line: string): AgentEvent | undefined {
  const trimmed = line.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed) as AgentEvent;
  } catch (error) {
    return {
      type: "error",
      message: error instanceof Error ? error.message : "Failed to parse sidecar event"
    };
  }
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

export function createNdjsonParser(onEvent: (event: AgentEvent) => void) {
  let buffer = "";

  function drain(final = false) {
    const lines = buffer.split("\n");
    const completeLines = final ? lines : lines.slice(0, -1);
    buffer = final ? "" : lines.at(-1) ?? "";

    for (const line of completeLines) {
      const event = parseAgentEventLine(line);
      if (event) onEvent(event);
    }
  }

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

function asRecord(value: JsonValue | undefined): Record<string, JsonValue> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : undefined;
}
