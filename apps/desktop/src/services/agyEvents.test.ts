import { expect, it } from "vitest";
import { agyEventsFromResult, agyEventsFromUpdate, createAgyUpdateState } from "./agyEvents";

it("maps a text chunk straight to text_delta", () => {
  const state = createAgyUpdateState();
  expect(agyEventsFromUpdate(state, {
    sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Created" }, messageId: "step-5"
  })).toEqual([{ type: "text_delta", text: "Created" }]);
});

it("accumulates thought chunks by messageId and flushes one reasoning message on the next event", () => {
  const state = createAgyUpdateState();
  expect(agyEventsFromUpdate(state, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "想一下" }, messageId: "step-1" }))
    .toEqual([]);
  expect(agyEventsFromUpdate(state, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "……好了" }, messageId: "step-1" }))
    .toEqual([]);
  expect(agyEventsFromUpdate(state, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done" }, messageId: "step-2" }))
    .toEqual([
      { type: "sdk_message", messageType: "reasoning", payload: "想一下……好了" },
      { type: "text_delta", text: "Done" }
    ]);
});

it("starts a tool once per id, mapping by kind", () => {
  const state = createAgyUpdateState();
  const start = {
    sessionUpdate: "tool_call", toolCallId: "call_9", name: "write_file", status: "in_progress", kind: "edit",
    title: "File a.txt", locations: [{ path: "/abs/a.txt" }],
    rawInput: { Content: "hi\n", Overwrite: true, Path: "/abs/a.txt" }
  };
  expect(agyEventsFromUpdate(state, start)).toEqual([
    { type: "tool_start", toolUseId: "call_9", name: "Write", input: { file_path: "/abs/a.txt", content: "hi\n" } }
  ]);
  // A second tool_call for the same id must not start it again.
  expect(agyEventsFromUpdate(state, start)).toEqual([]);
});

it("maps an edit without Overwrite to Edit, and execute to Bash", () => {
  const state = createAgyUpdateState();
  expect(agyEventsFromUpdate(state, {
    sessionUpdate: "tool_call", toolCallId: "call_1", kind: "edit", title: "Edit a.txt",
    rawInput: { Content: "new text", Path: "/abs/a.txt" }
  })).toEqual([
    { type: "tool_start", toolUseId: "call_1", name: "Edit", input: { file_path: "/abs/a.txt", new_string: "new text" } }
  ]);
  expect(agyEventsFromUpdate(state, {
    sessionUpdate: "tool_call", toolCallId: "call_2", name: "run_command", kind: "execute", title: "ls",
    rawInput: { CommandLine: "ls", WaitMsBeforeAsync: 5000, toolSummary: "List workspace directory" }
  })).toEqual([
    { type: "tool_start", toolUseId: "call_2", name: "Bash", input: { command: "ls" } }
  ]);
  expect(agyEventsFromUpdate(state, {
    sessionUpdate: "tool_call", toolCallId: "call_3", kind: "read", title: "Read a.txt",
    rawInput: { Path: "/abs/a.txt" }
  })).toEqual([
    { type: "tool_start", toolUseId: "call_3", name: "Read", input: { file_path: "/abs/a.txt" } }
  ]);
});

it("stops a tool once per id, preferring rawOutput then content text then diff newText then title", () => {
  const state = createAgyUpdateState();
  agyEventsFromUpdate(state, { sessionUpdate: "tool_call", toolCallId: "call_9", kind: "edit", title: "File a.txt", rawInput: { Path: "/abs/a.txt" } });
  expect(agyEventsFromUpdate(state, {
    sessionUpdate: "tool_call_update", toolCallId: "call_9", status: "completed",
    content: [{ type: "diff", path: "/abs/a.txt", newText: "hi\n" }]
  })).toEqual([{ type: "tool_stop", toolUseId: "call_9", content: "hi\n" }]);
  // A second update for the same id must not stop it again.
  expect(agyEventsFromUpdate(state, { sessionUpdate: "tool_call_update", toolCallId: "call_9", status: "completed" })).toEqual([]);
});

it("marks a failed tool_call_update as an error", () => {
  const state = createAgyUpdateState();
  agyEventsFromUpdate(state, { sessionUpdate: "tool_call", toolCallId: "call_2", kind: "execute", title: "false", rawInput: { CommandLine: "false" } });
  expect(agyEventsFromUpdate(state, { sessionUpdate: "tool_call_update", toolCallId: "call_2", status: "failed", rawOutput: "boom" }))
    .toEqual([{ type: "tool_stop", toolUseId: "call_2", content: "boom", isError: true }]);
});

it("starts a tool from an update that arrives before its tool_call, then still stops it once", () => {
  const state = createAgyUpdateState();
  expect(agyEventsFromUpdate(state, { sessionUpdate: "tool_call_update", toolCallId: "call_7", status: "completed", rawOutput: "done" }))
    .toEqual([
      { type: "tool_start", toolUseId: "call_7", name: "Tool", input: {} },
      { type: "tool_stop", toolUseId: "call_7", content: "done" }
    ]);
  expect(agyEventsFromUpdate(state, { sessionUpdate: "tool_call", toolCallId: "call_7", kind: "execute", title: "ls", rawInput: { CommandLine: "ls" } }))
    .toEqual([]);
});

it("remembers the last usage_update for the final result's contextUsage", () => {
  const state = createAgyUpdateState();
  expect(agyEventsFromUpdate(state, { sessionUpdate: "usage_update", used: 13878, size: 1048576 })).toEqual([]);
  expect(agyEventsFromResult(state, "end_turn", { inputTokens: 18089, outputTokens: 341 }, "example-model-high")).toEqual([
    {
      type: "result", subtype: "success",
      usage: { inputTokens: 18089, outputTokens: 341 },
      contextUsage: { totalTokens: 13878, maxTokens: 1048576, model: "example-model-high" }
    }
  ]);
});

it("ignores unknown session/update kinds", () => {
  const state = createAgyUpdateState();
  for (const kind of ["session_info_update", "available_commands_update", "config_option_update", "current_mode_update", "something_new"]) {
    expect(agyEventsFromUpdate(state, { sessionUpdate: kind })).toEqual([]);
  }
  expect(agyEventsFromUpdate(state, "not an object")).toEqual([]);
  expect(agyEventsFromUpdate(state, null)).toEqual([]);
});

it("maps end_turn to success and cancelled to no output at all", () => {
  expect(agyEventsFromResult(createAgyUpdateState(), "end_turn", undefined, undefined))
    .toEqual([{ type: "result", subtype: "success" }]);
  expect(agyEventsFromResult(createAgyUpdateState(), "cancelled", undefined, undefined)).toEqual([]);
});

it("flushes any pending reasoning before reporting the final result", () => {
  const state = createAgyUpdateState();
  agyEventsFromUpdate(state, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "最后想法" }, messageId: "step-1" });
  expect(agyEventsFromResult(state, "end_turn", undefined, undefined)).toEqual([
    { type: "sdk_message", messageType: "reasoning", payload: "最后想法" },
    { type: "result", subtype: "success" }
  ]);
});

it("turns max_tokens, max_turn_requests and refusal into explained errors", () => {
  expect(agyEventsFromResult(createAgyUpdateState(), "max_tokens", undefined, undefined))
    .toEqual([{ type: "error", message: expect.stringContaining("最大") }]);
  expect(agyEventsFromResult(createAgyUpdateState(), "max_turn_requests", undefined, undefined))
    .toEqual([{ type: "error", message: expect.stringContaining("次数") }]);
  expect(agyEventsFromResult(createAgyUpdateState(), "refusal", undefined, undefined))
    .toEqual([{ type: "error", message: expect.stringContaining("拒绝") }]);
});

it("maps Target and Replacement including a deletion", () => {
  expect(agyEventsFromUpdate(createAgyUpdateState(), {
    sessionUpdate: "tool_call", toolCallId: "e", kind: "edit",
    rawInput: { Path: "a", Target: "old", Replacement: "", Content: "ignored" }
  })).toMatchObject([{ name: "Edit", input: { file_path: "a", old_string: "old", new_string: "" } }]);
});

it.each([0, 2])("reads nested tool text and checks exit_code %i", exit_code => {
  const events = agyEventsFromUpdate(createAgyUpdateState(), {
    sessionUpdate: "tool_call_update", toolCallId: "x", status: "completed", rawOutput: { exit_code },
    content: [{ type: "content", content: { type: "text", text: "output" } }]
  });
  expect(events[1]).toEqual({ type: "tool_stop", toolUseId: "x", content: "output", ...(exit_code ? { isError: true } : {}) });
});

it("uses tool metadata when the update arrives first", () => {
  const state = createAgyUpdateState();
  const call = { toolCallId: "b", kind: "execute", rawInput: { CommandLine: "ls" } };
  expect(agyEventsFromUpdate(state, { ...call, sessionUpdate: "tool_call_update" }))
    .toMatchObject([{ name: "Bash", input: { command: "ls" } }]);
  expect(agyEventsFromUpdate(state, { ...call, sessionUpdate: "tool_call" })).toEqual([]);
});
