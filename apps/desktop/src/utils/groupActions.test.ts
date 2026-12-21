import { expect, it } from "vitest";
import { defaultWorkspaceState as seed } from "../constants";
import { normalizeWorkspaceState } from "../services/workspaceStore";
import { deleteGroup, deleteGroupSession } from "./groupActions";

const team = { name: "同名群", memberIds: ["a","b"], coordinatorId: "a", allowTemporary: false, mode: "free" as const, goal: "", memory: "" };
const session = { id: "original", title: "会话", age: "", status: "idle" as const, team };
const run = seed.runStateByThread[seed.activeThreadId];
const state = { ...seed, activeThreadId: "second",
  chats: [session, { ...session, groupId: "original", id: "second" }, { ...session, id: "other" }],
  runStateByThread: { ...seed.runStateByThread, original: run, second: run, other: run },
  taskRunsById: { job: { id: "job", threadId: "second", status: "complete" as const, prompt: "hello", createdAt: 1 } }
};
it("removes every session and task in a group without touching a namesake or project", () => {
  const next = deleteGroup(state, "original", new Set());
  expect(next.projects).toBe(state.projects);
  const loaded = normalizeWorkspaceState(JSON.parse(JSON.stringify(next)),seed);
  expect(loaded.activeThreadId).toBe("other");
  expect(loaded.chats?.map(item => item.id)).toEqual(["other"]);
  expect(loaded.taskRunsById).toEqual({});
  expect(loaded.runStateByThread).not.toHaveProperty("second");
  expect(loaded.runStateByThread).not.toHaveProperty("original");
});
it("protects all sessions while one has pending work", () => {
  expect(deleteGroup(state, "original", new Set(["original"]))).toBe(state);
  const busy = {...state, runStateByThread:{...state.runStateByThread, second:{...run, status:"running" as const}}};
  expect(deleteGroup(busy, "original", new Set())).toBe(busy);
});

it("removes only the selected session and switches to its sibling after reload", () => {
  const next = deleteGroupSession(state, "second", new Set(), "fresh", run);
  const loaded = normalizeWorkspaceState(JSON.parse(JSON.stringify(next)), seed);
  expect(loaded.activeThreadId).toBe("original");
  expect(loaded.chats?.map(item => item.id)).toEqual(["original", "other"]);
  expect(loaded.taskRunsById).toEqual({});
  expect(loaded.runStateByThread).not.toHaveProperty("second");
});
it("retains group identity after deleting its original and last sessions", () => {
  const next = deleteGroupSession(state, "original", new Set(["second"]), "unused", run);
  expect(next.activeThreadId).toBe("second");
  expect(next.taskRunsById.job).toBe(state.taskRunsById.job);
  const last = deleteGroupSession(next, "second", new Set(), "fresh", run);
  const loaded = normalizeWorkspaceState(JSON.parse(JSON.stringify(last)), seed);
  expect(loaded.activeThreadId).toBe("fresh");
  expect(loaded.chats?.[0]).toMatchObject({ id: "fresh", groupId: "original", team: {name: team.name} });
  expect(loaded.runStateByThread.fresh.transcript).toEqual([]);
});
it("protects queued and waiting sessions", () => {
  expect(deleteGroupSession(state, "second", new Set(["second"]), "fresh", run)).toBe(state);
  const queued = {...state, outbox: {second: [{prompt:"later"}]}};
  expect(deleteGroupSession(queued, "second", new Set(), "fresh", run)).toBe(queued);
});
