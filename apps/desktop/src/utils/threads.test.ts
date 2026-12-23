import { describe, expect, it } from "vitest";
import type { Project, ThreadItem, WorkspaceState } from "../types/app";
import { findEmptyThread, shouldContinueSession, touchThread } from "./threads";

const thread = (patch: Partial<ThreadItem> = {}): ThreadItem =>
  ({ id: "t1", title: "新对话", age: "刚刚", status: "idle", ...patch });
const project = (...threads: ThreadItem[]): Project => ({ id: "p", name: "P", path: "/p", threads });
const state = (patch: Partial<WorkspaceState> = {}) =>
  ({ projects: [], activeThreadId: "", runStateByThread: {}, taskRunsById: {}, ...patch }) as WorkspaceState;
const run = (transcript: unknown[]) => ({ transcript, events: [], changedFiles: [], status: "idle" }) as never;

describe("findEmptyThread", () => {
  it("reuses a chat that has nothing in it", () => {
    expect(findEmptyThread(project(thread()), state())?.id).toBe("t1");
    expect(findEmptyThread(project(thread()), state({ runStateByThread: { t1: run([{ id: "m", text: "提示", tone: "subtle" }]) } }))?.id).toBe("t1");
  });

  it.each([
    ["a user message", thread(), { runStateByThread: { t1: run([{ id: "m", text: "hi", tone: "user" }]) } }],
    ["a draft", thread(), { drafts: { t1: "半句话" } }],
    ["an attachment", thread(), { attachments: { t1: ["/a.png"] } }],
    ["a queued message", thread(), { outbox: { t1: ["下一条"] } }],
    ["a task run", thread(), { taskRunsById: { r: { id: "r", threadId: "t1", prompt: "x", status: "queued", createdAt: 1 } } }],
    ["a team", thread({ team: {} as never }), {}],
    ["a bot", thread({ botId: "b" }), {}],
    ["an isolated task", thread({ workspaceMode: "isolated" }), {}],
    ["a comparison", thread({ comparison: "c" }), {}]
  ] as const)("does not reuse a chat with %s", (_name, item, patch) => {
    expect(findEmptyThread(project(item), state(patch as never))).toBeUndefined();
  });
});

it("stamps the thread wherever it is listed", () => {
  const next = touchThread(state({ projects: [project(thread(), thread({ id: "t2" }))], chats: [thread()] }), "t1", 42);
  expect(next.projects[0].threads.map(item => item.updatedAt)).toEqual([42, undefined]);
  expect(next.chats?.[0].updatedAt).toBe(42);
});

it("continues only a fresh, plain chat", () => {
  expect(shouldContinueSession({})).toBe(true);
  expect(shouldContinueSession({ sessionId: "s" })).toBe(false);
  expect(shouldContinueSession({ team: true })).toBe(false);
  expect(shouldContinueSession({ policy: true })).toBe(false);
});
