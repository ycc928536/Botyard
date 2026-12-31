import {expect,it} from "vitest";
import {archive,memoryFor,memoryKey,recentSpend,researchPrompt} from "./workspaceExtras";
import {defaultWorkspaceState} from "../constants";
import {normalizeWorkspaceState} from "../services/workspaceStore";
it("keeps notes scoped to an exact directory",()=>{
  localStorage.setItem(memoryKey("/repo"),"test");
  expect(memoryFor("/repo")).toBe("test");
  expect(memoryFor("/repo/sub")).toBe("");
  expect(memoryFor()).toBe("");
});
it("keeps history without a resumable queue",()=>{
  const snapshot=JSON.parse(archive({...defaultWorkspaceState,outbox:{t:[{prompt:"write files"}]}}));
  expect(snapshot.outbox).toBeUndefined();
  expect(normalizeWorkspaceState(snapshot,defaultWorkspaceState).taskRunsById).toEqual({});
});
it("tracks missing amounts independently",()=>{
  const now=Date.now();
  expect(recentSpend([{timestamp:now},{timestamp:now,costUsd:.3},{timestamp:0,costUsd:20}],now)).toEqual({usd:.3,unknown:1});
});
it("provides the watch list and evidence requirements",()=>{
  expect(researchPrompt("周报","ABC")).toMatch(/ABC[\s\S]*来源链接/);
});
