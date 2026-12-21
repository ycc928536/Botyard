import { deleteProject, deleteProjectSession } from "./groupActions";
import { expect, it } from "vitest";
import { defaultWorkspaceState as seed } from "../constants";
import { normalizeWorkspaceState } from "../services/workspaceStore";
import { changeProject, visibleProjects } from "./projectActions";

const id = seed.projects[0].id;
const empty = new Set<string>();
it("archives the last project and preserves its conversations across reload", () => {
  const archived = changeProject(seed, {type:"archive", id}, empty);
  const saved = normalizeWorkspaceState(JSON.parse(JSON.stringify(archived)), seed);
  expect(visibleProjects(saved.projects)).toHaveLength(0);
  expect(saved.activeThreadId).toBe("");
  const restored = changeProject(saved, {type:"restore", id}, empty);
  expect(restored.activeThreadId).toBe(seed.activeThreadId);
  expect(restored.projects[0].path).toBe(seed.projects[0].path);
  expect(restored.runStateByThread[seed.activeThreadId].transcript).toEqual(seed.runStateByThread[seed.activeThreadId].transcript);
});
it("pins, renames and moves focus while preserving paths and blocked tasks", () => {
  const second = {...seed.projects[0],id:"second",threads:[{...seed.projects[0].threads[0],id:"two"}]};
  const state = {...seed, projects:[...seed.projects,second]};
  expect(changeProject(state,{type:"archive",id},new Set([state.activeThreadId]))).toBe(state);
  const pinned = changeProject(state,{type:"pin",id:"second"},empty);
  expect(visibleProjects(pinned.projects)[0].id).toBe("second");
  const renamed = changeProject(pinned,{type:"rename",id:"second",name:"  新名称  "},empty);
  expect(renamed.projects[1]).toMatchObject({name:"新名称",path:second.path});
  expect(changeProject(renamed,{type:"archive",id},empty).activeThreadId).toBe("two");
});

it("restores the selected conversation instead of defaulting to the first", () => {
  const selected = "second-thread";
  const first = seed.projects[0];
  const state = { ...seed, activeThreadId: selected, projects: [{...first,
    threads: [...first.threads, {...first.threads[0], id: selected, status: "idle" as const}]}] };
  const archived = changeProject(state, {id, type:"archive"}, empty);
  const restored = changeProject(normalizeWorkspaceState(archived, seed), {id,type:"restore"},empty);
  expect(restored.activeThreadId).toBe(selected);
});

it("blocks linked work before archive, then detaches chats without erasing history", () => {
  const chat = { ...seed.projects[0].threads[0], id: "chat", projectId: id };
  const run = { ...seed.runStateByThread[seed.activeThreadId], transcript: [{ id: "a", text: "history" }],
    changedFiles: [{ path: "one", plus: 1, minus: 0 }], sessionId: "old" };
  const state = { ...seed, chats: [chat], runStateByThread: { ...seed.runStateByThread, chat: run } };
  const action = { type: "archive" as const, id };
  expect(changeProject(state, action, new Set(["chat"]))).toBe(state);
  const busy = { ...state, taskRunsById: {
    queued: { id: "queued", threadId: "chat", prompt: "task", createdAt: 0, status: "queued" as const }
  }};
  expect(changeProject(busy, action, empty)).toBe(busy);
  const result = changeProject(state, action, empty);
  expect(result.activeThreadId).toBe("chat");
  expect(result.chats?.[0].projectId).toBeUndefined();
  const reset = result.runStateByThread.chat;
  expect(reset.sessionId).toBeUndefined();
  expect(reset.changedFiles).toEqual([]);
  expect(reset.transcript[0].text).toBe("history");
  expect(reset.transcript.at(-1)?.id).toBe(result.chats?.[0].contextStart);
  expect(run.sessionId).toBe("old");
});

it("removes project sessions and keeps a deleted workspace empty across reload",()=>{
  const active=seed.activeThreadId;
  const state={...seed,drafts:{[active]:"draft"},attachments:{[active]:["file"]}};
  const run=state.runStateByThread[active];
  expect(deleteProjectSession(state,active,new Set([active]),"fresh",run)).toBe(state);
  const next=deleteProjectSession(state,active,empty,"fresh",run);
  expect(next.activeThreadId).not.toBe(active);
  expect(next.runStateByThread[active]).toBeUndefined();
  expect(next.drafts).toEqual({});
  expect(next.attachments).toEqual({});
  const deleted=deleteProject(next,id,empty);
  expect(normalizeWorkspaceState(JSON.parse(JSON.stringify(deleted)),seed).projects).toEqual([]);
});
