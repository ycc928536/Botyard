import { describe, expect, it, vi } from "vitest";
import type { Writable } from "node:stream";

import type { SidecarCommand, SidecarEnvelope } from "@app/protocol";

import { runSidecarCommandLoop } from "./index.js";
import { createApprovalBuffer } from "./runManager.js";

describe("approval decision queue", () => {
  it("resolves decisions that arrive after a waiter is registered", async () => {
    const queue = createApprovalBuffer();
    const decisionPromise = queue.waitForDecision("approval-1");

    queue.push({ type: "approval_decision", approvalId: "approval-1", behavior: "allow" });

    await expect(decisionPromise).resolves.toEqual({
      type: "approval_decision",
      approvalId: "approval-1",
      behavior: "allow",
    });
  });

  it("buffers decisions that arrive before a waiter is registered", async () => {
    const queue = createApprovalBuffer();

    queue.push({ type: "approval_decision", approvalId: "approval-2", behavior: "deny" });

    await expect(queue.waitForDecision("approval-2")).resolves.toEqual({
      type: "approval_decision",
      approvalId: "approval-2",
      behavior: "deny",
    });
  });
});

describe("sidecar command loop", () => {
  it("routes multiple start, control, and approval commands by run ID", async () => {
    const handle = vi.fn<(command: SidecarCommand) => Promise<void>>(async () => undefined);

    await runSidecarCommandLoop({
      input: chunks(
        `${JSON.stringify(startCommand("run-a"))}\n`,
        `${JSON.stringify(controlCommand("run-a"))}\n${JSON.stringify(approvalCommand("run-b", "approval-b"))}\n`,
      ),
      output: sink().stream,
      manager: { handle },
    });

    expect(handle.mock.calls.map(([command]) => command)).toEqual([
      startCommand("run-a"),
      controlCommand("run-a"),
      approvalCommand("run-b", "approval-b"),
      { type: "shutdown" },
    ]);
  });

  it("parses a JSON command split across stdin chunks", async () => {
    const handle = vi.fn<(command: SidecarCommand) => Promise<void>>(async () => undefined);
    const command = startCommand("split-run");
    const line = `${JSON.stringify(command)}\n`;

    await runSidecarCommandLoop({
      input: chunks(line.slice(0, 17), line.slice(17)),
      output: sink().stream,
      manager: { handle },
    });

    expect(handle.mock.calls.map(([received]) => received)).toEqual([command, { type: "shutdown" }]);
  });

  it("preserves a multibyte Chinese prompt split across UTF-8 chunks", async () => {
    const handle = vi.fn<(command: SidecarCommand) => Promise<void>>(async () => undefined);
    const command = { ...startCommand("utf8-run"), request: { id: "request-utf8", prompt: "处理中文提示" } };
    const line = Buffer.from(`${JSON.stringify(command)}\n`, "utf8");
    const splitAt = line.indexOf(Buffer.from("中", "utf8")) + 1;

    await runSidecarCommandLoop({
      input: chunks(line.subarray(0, splitAt), line.subarray(splitAt)),
      output: sink().stream,
      manager: { handle },
    });

    expect(handle.mock.calls[0]?.[0]).toEqual(command);
  });

  it("emits an error envelope for malformed input and continues with later commands", async () => {
    const output = sink();
    const handle = vi.fn<(command: SidecarCommand) => Promise<void>>(async () => undefined);
    const command = startCommand("recovered-run");

    await runSidecarCommandLoop({
      input: chunks(`{oops}\n${JSON.stringify(command)}\n`),
      output: output.stream,
      manager: { handle },
    });

    expect(handle.mock.calls.map(([received]) => received)).toEqual([command, { type: "shutdown" }]);
    expect(output.envelopes()).toContainEqual({
      type: "event",
      runId: "sidecar",
      event: expect.objectContaining({ type: "error", code: "invalid_sidecar_command" }),
    });
  });

  it("keeps processing commands after a handler exception", async () => {
    const output = sink();
    const rejected = startCommand("rejected-run");
    const recovered = startCommand("recovered-run");
    const handle = vi.fn<(command: SidecarCommand) => Promise<void>>(async (command) => {
      if ("runId" in command && command.runId === rejected.runId) throw new Error("handler failed");
    });

    await runSidecarCommandLoop({
      input: chunks(`${JSON.stringify(rejected)}\n${JSON.stringify(recovered)}\n`),
      output: output.stream,
      manager: { handle },
    });

    expect(handle.mock.calls.map(([command]) => command)).toEqual([rejected, recovered, { type: "shutdown" }]);
    expect(output.envelopes()).toContainEqual({
      type: "event",
      runId: rejected.runId,
      event: expect.objectContaining({ type: "error", code: "sidecar_command_handler_error" }),
    });
  });

  it("serializes manager envelopes as stdout NDJSON", async () => {
    const output = sink();
    const envelope: SidecarEnvelope = {
      type: "event",
      runId: "run-a",
      event: { type: "text_delta", text: "hello" },
    };

    await runSidecarCommandLoop({
      input: chunks(`${JSON.stringify(startCommand("run-a"))}\n`),
      output: output.stream,
      createManager: (emit) => ({
        handle: async (command) => {
          if (command.type !== "shutdown") emit(envelope);
        },
      }),
    });

    expect(output.envelopes()).toEqual([envelope]);
  });

  it("stops after shutdown, closes the input, and resolves the loop", async () => {
    const handle = vi.fn<(command: SidecarCommand) => Promise<void>>(async () => undefined);
    const input = chunks(`${JSON.stringify({ type: "shutdown" })}\n${JSON.stringify(startCommand("ignored"))}\n`);

    await expect(runSidecarCommandLoop({
      input,
      output: sink().stream,
      manager: { handle },
    })).resolves.toBeUndefined();

    expect(handle).toHaveBeenCalledExactlyOnceWith({ type: "shutdown" });
    expect(input.destroy).toHaveBeenCalledOnce();
  });

  it("processes a final command and resolves on stdin EOF without a trailing newline", async () => {
    const handle = vi.fn<(command: SidecarCommand) => Promise<void>>(async () => undefined);
    const command = startCommand("eof-run");

    await expect(runSidecarCommandLoop({
      input: chunks(JSON.stringify(command)),
      output: sink().stream,
      manager: { handle },
    })).resolves.toBeUndefined();

    expect(handle.mock.calls.map(([received]) => received)).toEqual([command, { type: "shutdown" }]);
  });

  it("converts stderr diagnostics to SDK-message envelopes without treating them as run errors", async () => {
    const output = sink();
    const stderr = sink();

    await runSidecarCommandLoop({
      input: chunks(`${JSON.stringify(startCommand("run-a"))}\n`),
      output: output.stream,
      stderr: stderr.stream,
      manager: {
        handle: async (command) => {
          if (command.type !== "shutdown") stderr.stream.write("SDK diagnostic\\n");
        },
      },
    });

    expect(stderr.writes).toEqual(["SDK diagnostic\\n"]);
    expect(output.envelopes()).toContainEqual({
      type: "event",
      runId: "sidecar",
      event: {
        type: "sdk_message",
        messageType: "sidecar_stderr",
        payload: { message: "SDK diagnostic\\n" },
      },
    });
    expect(output.envelopes()).not.toContainEqual(expect.objectContaining({
      event: expect.objectContaining({ type: "error" }),
    }));
  });
});

function startCommand(runId: string): Extract<SidecarCommand, { type: "start" }> {
  return {
    type: "start",
    runId,
    userMessageId: "11111111-1111-4111-8111-111111111111",
    request: { id: `request-${runId}`, prompt: "hello" },
  };
}

function controlCommand(runId: string): Extract<SidecarCommand, { type: "control" }> {
  return { type: "control", runId, requestId: "control-1", action: "interrupt" };
}

function approvalCommand(runId: string, approvalId: string): Extract<SidecarCommand, { type: "approval_decision" }> {
  return { type: "approval_decision", runId, approvalId, behavior: "allow" };
}

function chunks(...values: Array<string | Uint8Array>) {
  const destroy = vi.fn();
  return {
    destroy,
    async *[Symbol.asyncIterator]() {
      yield* values;
    },
  };
}

function sink(): { stream: Pick<Writable, "write">; writes: string[]; envelopes: () => SidecarEnvelope[] } {
  const writes: string[] = [];
  return {
    stream: {
      write(chunk: string | Uint8Array) {
        writes.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
        return true;
      },
    },
    writes,
    envelopes: () => writes
      .filter((line) => line.endsWith("\n"))
      .map((line) => JSON.parse(line) as SidecarEnvelope),
  };
}
