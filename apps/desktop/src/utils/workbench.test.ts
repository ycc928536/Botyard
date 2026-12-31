import { canResume, resumeTurn, resumeContext } from "./taskRecovery";
import { expect,it } from "vitest";
import { advance, enqueueTurn } from "./workbench";
import { normalizeWorkspaceState } from "../services/workspaceStore";
import type { WorkspaceState, ThreadItem } from "../types/app";
const thread: ThreadItem={id:"a",title:"test",age:"now",status:"active",summary:"prior"};
const base: WorkspaceState={
  activeThreadId:"a",projects:[{id:"p",name:"p",path:"/p",threads:[thread]}],
  runStateByThread:{},taskRunsById:{}, drafts:{a:"hello"},attachments:{a:["/p/code"]},
  outbox:{a:[{prompt:"second",cwd:"/p"},{prompt:"third",cwd:"/p"}]},codexModel:"test"
};
it("restores drafts, attachments, queue, model and branch summary",()=>{
  const state=normalizeWorkspaceState(JSON.parse(JSON.stringify(base)),base);
  expect(state).toMatchObject(base);
});
it("only advances after success, once, preserving session and history",()=>{
  const state=enqueueTurn(base,thread,"first","/p");
  const run=state.runStateByThread.a;
  for(const status of ["cancelled","queued","running","error"] as const){
    run.status=status;
    expect(advance(state,new Set())).toBe(state);
  }
  run.status="complete";
  Object.values(state.taskRunsById)[0].status="complete";
  run.sessionId="session";
  expect(advance(state,new Set(["a"]))).toBe(state);
  const next=advance(state,new Set());
  expect(next.outbox?.a).toEqual([{prompt:"third",cwd:"/p"}]);
  expect(next.runStateByThread.a.transcript.map(t=>t.text)).toEqual(["first","second"]);
  expect(Object.values(next.taskRunsById).at(-1)?.sessionId).toBe("session");
  expect(advance(next,new Set())).toBe(next);
});
it("does not redirect queued prompts to a changed directory",()=>{
  const state=enqueueTurn(base,thread,"first","/p");
  state.runStateByThread.a.status="complete";
  state.projects=[{...base.projects[0],path:"/other"}];
  expect(advance(state,new Set())).toBe(state);
});


it("resumes only the latest matching turn, without duplicating its prompt, consuming drafts or reviving approvals",()=>{
  const state=enqueueTurn(base,thread,"请参考：/p/input\n更新接口","/p");
  const task=Object.values(state.taskRunsById)[0], run=state.runStateByThread.a;
  run.status=task.status="error";
  run.sessionId="old";
  run.transcript.push({id:"op",tone:"tool",text:"",tool:{name:"Bash",target:"echo private",id:"op",status:"running",output:"secret"}},
    {id:"op2",tone:"tool",text:"",tool:{name:"Edit",target:"a.ts",id:"op2",status:"done"}},
    {id:"answer",text:"完成第一步"},{id:"error",text:"error detail",tone:"error"});
  expect(resumeTurn(state,thread,task.id,"/other")).toBe(state);
  expect(canResume(task,{...thread,botId:"someone"},run,"/p")).toBe(false);
  expect(canResume(task,{...thread,contextStart:"answer"},run,"/p")).toBe(false);
  expect(canResume(task,thread,{...run,pendingApprovalId:"old"},"/p")).toBe(false);
  const resumed=resumeTurn(state,thread,task.id,"/p");
  expect(resumed.outbox).toEqual(base.outbox);
  expect(resumed.drafts).toEqual(base.drafts);
  expect(resumed.runStateByThread.a.sessionId).toBeUndefined();
  const latest=Object.values(resumed.taskRunsById).at(-1)!;
  expect(latest).toMatchObject({resumedFrom:task.id,status:"queued",prompt:task.prompt});
  expect(resumed.runStateByThread.a.transcript.filter(row=>row.tone==="user")).toHaveLength(1);
  const prompt=resumeContext(resumed.runStateByThread.a);
  expect(prompt).toContain("完成第一步");
  expect(prompt).toContain("a.ts");
  expect(prompt).not.toMatch(/private|secret|error detail/);
  latest.status=resumed.runStateByThread.a.status="error";
  expect(resumeTurn(resumed,thread,task.id,"/p")).toBe(resumed);
});

it("never sends a scheduled message early or across an approval boundary",()=>{
  const state=enqueueTurn(base,thread,"first","/p");
  state.runStateByThread.a.status="complete";
  Object.values(state.taskRunsById)[0].status="complete";
  state.outbox={a:[{prompt:"later",cwd:"/p",dueAt:Date.now()+60000}]};
  expect(advance(state,new Set(),"a")).toBe(state);
  expect(advance(state,new Set())).toBe(state);
  state.outbox.a[0].dueAt=Date.now()-1;
  expect(advance(state,new Set(["a"]))).toBe(state);
  const sent=advance(state,new Set(),"a");
  expect(sent.outbox?.a).toEqual([]);
  expect(sent.runStateByThread.a.transcript.at(-1)?.text).toBe("later");
  expect(advance(sent,new Set(),"a")).toBe(sent);
});
