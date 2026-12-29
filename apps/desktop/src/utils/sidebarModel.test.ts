import { afterEach, expect, it } from "vitest";
import type { Project, ThreadItem } from "../types/app";
import { loadLastThreads, looseChats, modeOfThread, rememberThread, threadForMode } from "./sidebarModel";

afterEach(() => { localStorage.clear(); });

function thread(id: string, patch: Partial<ThreadItem> = {}): ThreadItem {
  return { id, title: id, age: "", status: "active", ...patch };
}
function project(id: string, threads: ThreadItem[]): Project {
  return { id, name: id, threads };
}

it("puts every project thread under the chat mode, bot-bound and team ones included", () => {
  const projects = [project("p1", [thread("plain"), thread("botBound", { botId: "b1" }), thread("teamChat", { team: { mode: "auto", members: [] } as never })])];
  for (const id of ["plain", "botBound", "teamChat"]) expect(modeOfThread(projects, [], id)).toBe("projects");
});

it("puts a loose team, bot-main or bot-bound chat under the bot mode", () => {
  const chats = [thread("loose-team", { team: { mode: "auto", members: [] } as never }), thread("loose-main", { botMain: true }), thread("loose-bound", { botId: "b1" })];
  for (const chat of chats) expect(modeOfThread([], chats, chat.id)).toBe("bots");
});

it("puts a plain loose chat under the chat mode, in the no-project group", () => {
  const chats = [thread("solo")];
  expect(modeOfThread([], chats, "solo")).toBe("projects");
});

it("lists only the loose chats with no team, bot-main or bot binding", () => {
  const chats = [thread("solo"), thread("bound", { botId: "b1" }), thread("main", { botMain: true }), thread("team", { team: { mode: "auto", members: [] } as never })];
  expect(looseChats(chats)).toEqual([chats[0]]);
});

it("remembers and reloads the last thread opened per sidebar mode", () => {
  expect(loadLastThreads()).toEqual({});
  rememberThread("projects", "t1");
  rememberThread("bots", "b1");
  expect(loadLastThreads()).toEqual({ projects: "t1", bots: "b1" });
});

it("threadForMode opens the first thread once the remembered one is gone, and undefined with nothing left", () => {
  const projects = [project("p1", [thread("a"), thread("b")])];
  expect(threadForMode("projects", "deleted", projects, [])).toBe("a");
  expect(threadForMode("projects", "b", projects, [])).toBe("b");
  expect(threadForMode("bots", "anything", [], [])).toBeUndefined();
});
