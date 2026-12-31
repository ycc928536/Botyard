import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { WorkspaceState } from "../types/app";
import type { PeerSession } from "./peerChannel";
import { usePeerChannel } from "./usePeerChannel";

function setup() {
  const thread = (id: string) => ({ id, title: id, age: "", status: "active" as const });
  const state: WorkspaceState = {
    activeThreadId: "a",
    projects: [{ id: "p", name: "p", path: "/repo", threads: ["a","b","c"].map(thread) },
      { id: "q", name: "q", path: "/repo", threads: [thread("d"), {...thread("e"), workspaceMode:"isolated"}] }],
    taskRunsById: {},
    runStateByThread: Object.fromEntries(["a","b","c","d"].map(id => [id, { status: "running", transcript: [], events: [], changedFiles: [], approval: "pending", expandedFiles: false }]))
  };
  const send = vi.fn(async (_id: string, _prompt: string) => "message-id");
  const update = vi.fn();
  const { result } = renderHook(() => usePeerChannel(state, update, new Set(), { async *submit() {}, sendPromptToThread: send }));
  function join(id: string) {
    let session: PeerSession | undefined;
    act(() => { session = result.current.ref.current.join(state, id, "/repo"); });
    return session!;
  }
  return { result, send, join, state, update };
}

it("routes by project and agent, never broadcasts ambiguous messages", async () => {
  const { send, join } = setup();
  const a = join("a");
  join("b");
  const c = join("c");
  expect(join("d").guide).toBe("");
  expect(join("e")).toBeUndefined();
  expect(c.guide).toContain("A2");
  act(() => a.observe({type:"text_delta",text:"[[协作:不应广播]]\n[[协作:A3:我改接口]]\n"}));
  await waitFor(() => expect(send).toHaveBeenCalledWith("c", expect.stringContaining("我改接口")));
  expect(send.mock.calls.some(([id,prompt]) => id === "d" || prompt.includes("不应广播"))).toBe(false);
});

it("detects an overlapping relative and absolute edit and warns both peers", async () => {
  const { send, join, result } = setup();
  const a = join("a");
  const b = join("b");
  act(() => {
    a.observe({type:"tool_start",name:"Edit",toolUseId:"x",input:{file_path:"/repo/src/a.ts"}});
    b.observe({type:"text_delta",text:"[[占用:./src/a.ts]]\n"});
  });
  expect(result.current.room?.conflicts.has("src/a.ts")).toBe(true);
  for (const id of ["a","b"]) await waitFor(() => expect(send).toHaveBeenCalledWith(id, expect.stringContaining("可能同时修改")));
});

it("defers a directed message for Codex, without starting a turn for a presence notice", () => {
  const { join, state, send, update, result } = setup();
  state.projects[0].threads[0].runtime = "codex";
  const a = join("a");
  const b = join("b");
  act(() => b.observe({type:"result", subtype:"success", result:"[[协作:A1:接口是否可用]]"}));
  expect(send).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
  state.runStateByThread.a.status = "complete";
  act(() => a.finish());
  let next = state;
  for (const [apply] of update.mock.calls) next = apply(next);
  expect(Object.values(next.taskRunsById)).toEqual([
    expect.objectContaining({threadId:"a", cwd:"/repo", prompt:expect.stringContaining("接口是否可用")})
  ]);
  expect(result.current.room?.pending).toHaveLength(0);
});

it("shares recent changed paths without transcript or cross-project history", () => {
  const { join, state } = setup();
  for (const id of ["b","d"]) {
    const run = state.runStateByThread[id];
    run.status = "complete";
    run.changedFiles = [{ path:id + ".ts", plus:1, minus:0 }];
    run.transcript = [{id:"msg",text:"不要外发"}];
  }
  const a = join("a");
  expect(a.guide).toContain("b.ts");
  expect(a.guide).not.toContain("d.ts");
  expect(a.guide).not.toContain("不要外发");
});

it("keeps separate sender budgets and alerts both agents after many file conflicts", async () => {
  const { join, send } = setup();
  const a = join("a");
  const b = join("b");
  act(() => {
    for (let i = 0; i < 6; i++) {
      a.observe({type:"text_delta",text:"[[协作:A2:进度" + i + "]]\n[[占用:" + i + ".ts]]\n"});
      b.observe({type:"text_delta",text:"[[占用:" + i + ".ts]]\n"});
    }
    b.observe({type:"text_delta",text:"[[协作:A1:收到变更]]\n"});
  });
  await waitFor(() => expect(send).toHaveBeenCalledWith("a", expect.stringContaining("收到变更")));
  for (const id of ["a","b"]) await waitFor(() => expect(send).toHaveBeenCalledWith(id, expect.stringContaining("5.ts")));
});
