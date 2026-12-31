import { pathToFileURL } from "node:url";
import { StringDecoder } from "node:string_decoder";

import { isSidecarCommand, type SidecarCommand, type SidecarEnvelope } from "@app/protocol";

import { RunManager } from "./runManager.js";

type StdioChunk = string | Uint8Array;
type Output = { write(chunk: string): unknown };
type Stderr = { write(chunk: StdioChunk): unknown };
type CommandManager = Pick<RunManager, "handle">;

export type SidecarCommandLoopOptions = {
  input?: AsyncIterable<StdioChunk> & { destroy?: () => unknown };
  output?: Output;
  stderr?: Stderr;
  manager?: CommandManager;
  createManager?: (emit: (envelope: SidecarEnvelope) => void) => CommandManager;
};

const sidecarRunId = "sidecar";

/** Runs the long-lived NDJSON protocol until shutdown or stdin EOF. */
export async function runSidecarCommandLoop(options: SidecarCommandLoopOptions = {}): Promise<void> {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const emit = (envelope: SidecarEnvelope) => {
    try {
      output.write(`${JSON.stringify(envelope)}\n`);
    } catch {
      // A failed stdout sink must not terminate the command loop.
    }
  };
  const manager = options.manager ?? options.createManager?.(emit) ?? new RunManager({ emit });
  let hasShutdown = false;
  const shutdown = async () => {
    if (hasShutdown) return;
    hasShutdown = true;
    try {
      await manager.handle({ type: "shutdown" });
    } catch (error) {
      emitCommandError(emit, sidecarRunId, "sidecar_command_handler_error", error);
    }
  };
  const restoreStderr = bridgeStderr(options.stderr ?? process.stderr, (message) => {
    emit({
      type: "event",
      runId: sidecarRunId,
      event: { type: "sdk_message", messageType: "sidecar_stderr", payload: { message } },
    });
  });

  let buffer = "";
  const decoder = new StringDecoder("utf8");
  const inFlight = new Set<Promise<void>>();
  try {
    for await (const chunk of input) {
      buffer += decoder.write(Buffer.from(chunk));
      let newlineIndex = buffer.indexOf("\n");
      while (newlineIndex >= 0) {
        const line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);
        if (!(await handleLine(line, manager, emit, shutdown, inFlight))) {
          input.destroy?.();
          return;
        }
        newlineIndex = buffer.indexOf("\n");
      }
    }

    buffer += decoder.end();
    if (buffer.trim()) {
      await handleLine(buffer, manager, emit, shutdown, inFlight);
    }
    if (inFlight.size > 0) {
      await Promise.allSettled([...inFlight]);
    }
  } finally {
    await shutdown();
    restoreStderr();
  }
}

function shouldRunConcurrently(command: SidecarCommand): boolean {
  if (command.type === "start") return true;
  if (command.type !== "control") return false;
  return command.action === "skill_market"
    || command.action === "inspect"
    || command.action === "list_skills"
    || command.action === "rewind_preview"
    || command.action === "rewind_apply";
}

async function handleLine(
  line: string,
  manager: CommandManager,
  emit: (envelope: SidecarEnvelope) => void,
  shutdown: () => Promise<void>,
  inFlight: Set<Promise<void>>,
): Promise<boolean> {
  if (!line.trim()) return true;

  let command: SidecarCommand;
  try {
    const parsed: unknown = JSON.parse(line);
    if (!isSidecarCommand(parsed)) {
      throw new Error("Invalid sidecar command");
    }
    command = parsed;
  } catch (error) {
    emitCommandError(emit, sidecarRunId, "invalid_sidecar_command", error);
    return true;
  }

  if (command.type === "shutdown") {
    await shutdown();
    return false;
  }
  const run = async () => {
    try {
      await manager.handle(command);
    } catch (error) {
      emitCommandError(emit, "runId" in command ? command.runId : sidecarRunId, "sidecar_command_handler_error", error);
    }
  };
  if (shouldRunConcurrently(command)) {
    const task = run().finally(() => { inFlight.delete(task); });
    inFlight.add(task);
    return true;
  }
  await run();
  return true;
}

function emitCommandError(
  emit: (envelope: SidecarEnvelope) => void,
  runId: string,
  code: string,
  error: unknown,
): void {
  emit({
    type: "event",
    runId,
    event: {
      type: "error",
      code,
      message: error instanceof Error ? error.message : String(error),
    },
  });
}

function bridgeStderr(stderr: Stderr, onDiagnostic: (message: string) => void): () => void {
  const originalWrite = stderr.write;
  const forwardedWrite = (chunk: StdioChunk): unknown => {
    const result = originalWrite.call(stderr, chunk);
    onDiagnostic(toText(chunk));
    return result;
  };
  stderr.write = forwardedWrite;
  return () => {
    if (stderr.write === forwardedWrite) {
      stderr.write = originalWrite;
    }
  };
}

function toText(chunk: StdioChunk): string {
  return typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
}

async function main(): Promise<void> {
  await runSidecarCommandLoop();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch(() => {
    process.exitCode = 1;
  });
}
