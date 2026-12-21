import { expect,it,vi } from "vitest";
import { startIsolation } from "./teamWorktrees";

const {invoke,confirm}=vi.hoisted(()=>({invoke:vi.fn(),confirm:vi.fn()}));
vi.mock("@tauri-apps/api/core",()=>({invoke}));
vi.mock("@tauri-apps/plugin-dialog",()=>({confirm}));

it("attributes changes, blocks overlapping paths before gathering and respects a declined merge",async()=>{
  const workers=[{name:"甲",path:"a"},{name:"乙",path:"b"}];
  let conflict=true;
  invoke.mockImplementation(async (cmd,args)=>{
    if(cmd==="team_base") return "head";
    if(cmd==="create_task_worktree") return {cwd:"stage",branch:"batch"};
    if(cmd==="team_snapshot") return args.cwd;
    if(cmd==="team_patch") return args.publish ? ["a.ts","b.ts"] : [conflict ? "same.ts" : args.trees[0]+".ts"];
    throw new Error(cmd);
  });
  const isolation=await startIsolation("/repo",vi.fn(),()=>false);
  await expect(isolation.gather(workers)).rejects.toThrow("same.ts（甲、乙）");
  expect(invoke.mock.calls.some(([cmd,args])=>cmd==="team_patch" && !args.preview)).toBe(false);
  conflict=false;
  const changed=await isolation.gather(workers);
  expect(changed.get("b")).toEqual(["b.ts"]);
  confirm.mockResolvedValue(false);
  await expect(isolation.publish()).rejects.toThrow("未合并");
  expect(confirm.mock.calls[0][0]).toContain("a.ts · 甲");
  expect(invoke.mock.calls.some(([cmd,args])=>cmd==="team_patch" && args.publish && !args.preview)).toBe(false);
});

it("verifies both original trees and retains file ownership and merge consent on resume",async()=>{
  invoke.mockReset();
  const saved={head:"head",base:"revision",path:"stage"};
  let head="changed",stage="revision";
  invoke.mockImplementation(async(cmd,args)=>{
    if(cmd==="team_base") return head;
    if(cmd==="team_snapshot") return stage;
    if(cmd==="team_patch" && args.publish && args.preview) return ["a.ts"];
    throw Error(cmd);
  });
  const restore=()=>startIsolation("/repo",vi.fn(),()=>false,saved,[{name:"原作者",files:["a.ts"]}]);
  await expect(restore()).rejects.toThrow("已变化");
  head="head";stage="edited";
  await expect(restore()).rejects.toThrow("已变化");
  stage="revision";
  const work=await restore();
  expect(work.checkpoint()).toEqual(saved);
  confirm.mockResolvedValue(false);
  await expect(work.publish()).rejects.toThrow("未合并");
  expect(confirm.mock.calls.at(-1)![0]).toContain("a.ts · 原作者");
  expect(invoke.mock.calls.some(([c])=>c==="create_task_worktree")).toBe(false);
});
