import { expect, it } from "vitest";
import { codexEventsFromLine } from "./codexEvents";

it("maps thread.started to a session so the next turn can resume it", () => {
  expect(codexEventsFromLine('{"type":"thread.started","thread_id":"01a28ee9-888a-7031"}'))
    .toEqual([{ type: "session_start", sessionId: "01a28ee9-888a-7031" }]);
});

it("emits assistant text once, on completion", () => {
  const started = '{"type":"item.started","item":{"id":"i1","item_type":"assistant_message","text":"部分"}}';
  const done = '{"type":"item.completed","item":{"id":"i1","item_type":"assistant_message","text":"完整回答"}}';
  expect(codexEventsFromLine(started)).toEqual([]);
  expect(codexEventsFromLine(done)).toEqual([{ type: "text_delta", text: "完整回答" }]);
});

it("brackets a command with tool start and stop", () => {
  expect(codexEventsFromLine('{"type":"item.started","item":{"id":"c1","item_type":"command_execution","command":"ls -la"}}'))
    .toEqual([{ type: "tool_start", name: "Bash", toolUseId: "c1", input: { command: "ls -la" } }]);
  expect(codexEventsFromLine('{"type":"item.completed","item":{"id":"c1","item_type":"command_execution","command":"ls -la","aggregated_output":"a.txt","status":"completed"}}'))
    .toEqual([{ type: "tool_stop", toolUseId: "c1", content: "a.txt" }]);
});

it("flags a failed command as an error result", () => {
  expect(codexEventsFromLine('{"type":"item.completed","item":{"id":"c2","item_type":"command_execution","command":"false","aggregated_output":"boom","status":"failed"}}'))
    .toEqual([{ type: "tool_stop", toolUseId: "c2", content: "boom", isError: true }]);
});

it("summarises file changes by path", () => {
  expect(codexEventsFromLine('{"type":"item.completed","item":{"id":"f1","item_type":"file_change","changes":[{"path":"src/a.ts","kind":"modify"},{"path":"src/b.ts","kind":"add"}]}}'))
    .toEqual([{ type: "tool_stop", toolUseId: "f1", content: "Edit: src/a.ts、src/b.ts" }]);
});

it("turns a completed turn into a success result, forwarding its usage for token accounting", () => {
  expect(codexEventsFromLine('{"type":"turn.completed","usage":{"input_tokens":10}}'))
    .toEqual([{ type: "result", subtype: "success", usage: { input_tokens: 10 } }]);
  expect(codexEventsFromLine('{"type":"turn.completed"}'))
    .toEqual([{ type: "result", subtype: "success" }]);
});

it("surfaces the real reason a turn failed", () => {
  const quota = '{"type":"turn.failed","error":{"message":"You\\u2019ve hit your usage limit."}}';
  expect(codexEventsFromLine(quota)).toEqual([{ type: "error", message: "You’ve hit your usage limit." }]);
  expect(codexEventsFromLine('{"type":"error","message":"stream closed"}'))
    .toEqual([{ type: "error", message: "stream closed" }]);
});

it("ignores malformed lines and unknown event types", () => {
  expect(codexEventsFromLine("not json")).toEqual([]);
  expect(codexEventsFromLine("null")).toEqual([]);
  expect(codexEventsFromLine('{"type":"turn.started"}')).toEqual([]);
  expect(codexEventsFromLine('{"type":"item.completed","item":{"id":"x","item_type":"todo_list"}}')).toEqual([]);
});
