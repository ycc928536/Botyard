import {expect,it} from "vitest";
import {handoffContext,parseHandoff,resolveHandoff} from "./projectHandoff";
import type {WorkspaceState} from "../types/app";

it("recognizes direct assignments and leaves questions alone",()=>{
  expect(parseHandoff("把登录页交给前端会话去做")).toEqual({name:"前端",task:"登录页"});
  expect(parseHandoff("请交给「数据同步」处理：检查延迟")).toEqual({name:"数据同步",task:"检查延迟"});
  expect(parseHandoff("交给前端会话去做")).toEqual({name:"前端",task:""});
  expect(parseHandoff("让前端会话去检查页面")).toEqual({name:"前端",task:"检查页面"});
  expect(parseHandoff("把回归测试交给测试组")).toEqual({name:"测试组",task:"回归测试"});
  for (const text of ["交给前端会话去做吗？","不要交给前端会话去做","交给哪个会话去做","比如交给前端会话去做"]) expect(parseHandoff(text)).toBeUndefined();
});

it("prefers an exact title, exposes ambiguity and excludes other workspaces",()=>{
  const threads = ["前端","前端登录","前端测试","前端测试","前端","前端","前端"].map((title,i)=>({
    id:String(i),title,status:"idle" as const,age:"",cwd:i===4?"/other":undefined,botId:i===5?"bot":undefined,
    workspaceMode:i===6?"isolated" as const:undefined
  }));
  const state:WorkspaceState = {activeThreadId:"1",projects:[{id:"p",name:"项目",path:"/repo",threads}],taskRunsById:{},runStateByThread:{}};
  expect(resolveHandoff(state,"/repo","前端").map(t=>t.id)).toEqual(["0"]);
  expect(resolveHandoff(state,"/repo","测试").map(t=>t.id)).toEqual(["2","3"]);
  expect(resolveHandoff(state,"/repo","登录")).toHaveLength(0);
});

it("limits handoff context to the active history and excludes tools, credentials and nested transfers",()=>{
  const thread = {id:"a",title:"排查延迟",age:"",status:"idle" as const,contextStart:"reset",summary:"历史结论"};
  const state:WorkspaceState = {activeThreadId:"a",projects:[{id:"p",name:"项目",path:"/repo",threads:[thread]}],taskRunsById:{},
    runStateByThread:{a:{status:"running",approval:"pending",expandedFiles:false,events:[],changedFiles:[{path:"a.ts",plus:1,minus:0}],transcript:[
      {id:"old",tone:"user",text:"已清空的内容"},{id:"reset",tone:"subtle",text:"新上下文"},
      {id:"u",tone:"user",text:"检查连接池 PASSWORD=hidden123"},
      {id:"tool",tone:"tool",text:"工具日志"},{id:"a",text:"尚未验证，先跑测试"}
    ]}}};
  const {summary,previous} = handoffContext(state,"/repo");
  for(const text of ["历史结论","检查连接池","尚未验证","a.ts","仍在执行"]) expect(summary).toContain(text);
  expect(summary+previous).not.toMatch(/已清空|hidden123|工具日志/);
  state.runStateByThread.a.transcript.push({id:"next",tone:"user",text:"新任务"+summary});
  expect(handoffContext(state,"/repo").previous).toBe("新任务");
  thread.contextStart="missing";
  expect(handoffContext(state,"/repo").summary).not.toMatch(/检查连接池|尚未验证|a.ts/);
  expect(handoffContext(state,"/repo").previous).toBe("");
});
