import {fireEvent,render, screen, within} from "@testing-library/react";
import {expect,it} from "vitest";
import {ActivityList} from "./ActivityMenu";
import type {RunState,ToolCall} from "../types/app";
import {activityFor} from "../utils/activity";
import {applyAgentEvent,createUserMessage} from "../utils/transcript";
import {codexEventsFromLine} from "../services/codexEvents";

const state: RunState={status:"running",transcript:[],events:[],changedFiles:[],approval:"pending",expandedFiles:false};
function tool(name:string,input:object,output:string,scope="") {
  const call:ToolCall={id:crypto.randomUUID(),name,target:JSON.stringify(input),output,status:"done",scope};
  return {id:call.id,tone:"tool" as const,tool:call,text:name};
}
const create=tool("TaskCreate",{subject:"核对架构",description:"核对入口类"},"Task #1 created successfully: 核对架构");
const update=tool("TaskUpdate",{taskId:"1",status:"in_progress"},"Updated task #1 status");
const done=tool("TaskUpdate",{taskId:"1",status:"completed"},"Updated task #1 status");

it("updates one row in the open panel and removes completed commands",()=>{
  const running=applyAgentEvent({...state,transcript:[create,update]},{type:"tool_start",toolUseId:"a",name:"Bash",input:{command:"git status"}});
  const {rerender}=render(<ActivityList state={running}/>);
  const pop=within(document.body);
  expect(pop.getAllByText("核对架构")).toHaveLength(1);
  expect(pop.getByText("子任务 · 已完成 0 / 1")).toBeVisible();
  expect(pop.getByText("git status",{selector:"span"})).toBeVisible();
  const ended=applyAgentEvent(running,{type:"tool_stop",toolUseId:"a"});
  rerender(<ActivityList state={{...ended,transcript:[...ended.transcript,done]}}/>);
  expect(pop.queryByText("git status")).toBeNull();
  expect(pop.getByText("子任务 · 已完成 1 / 1")).toBeVisible();

});

it("separates concurrent member task numbers, deletion and previous turns",()=>{
  const other=tool("TaskCreate",{subject:"测试"},"Task #1 created successfully: 测试","member:");
  const rows=[create,other,update];
  const active=activityFor({...state,transcript:rows});
  expect(active.tasks.map(t=>t.phase)).toEqual(["running","pending"]);
  const deletion=tool("TaskUpdate",{taskId:"1",status:"deleted"},"ok");
  expect(activityFor({...state,transcript:[...rows,deletion]}).tasks.map(t=>t.title)).toEqual(["测试"]);
  expect(activityFor({...state,transcript:[...rows,createUserMessage("新问题")]}).tasks).toEqual([]);
  expect(activityFor({...state,status:"cancelled",transcript:rows}).tasks[0].phase).toBe("stopped");
});

it("merges background events, including their originating tool, and handles Codex plan replacements",()=>{
  const run=applyAgentEvent(state,{type:"tool_start",name:"Agent",toolUseId:"launch"});
  const started=applyAgentEvent(run,{type:"sdk_message",messageType:"background_task",payload:{id:"bg",description:"检查项目",status:"running",toolId:"launch"}});
  expect(activityFor(started).processes).toHaveLength(1);
  const ended=applyAgentEvent(started,{type:"sdk_message",messageType:"background_task",payload:{id:"bg",status:"completed"}});
  expect(activityFor(ended).processes[0]).toMatchObject({phase:"done",title:"检查项目"});
  let next=ended;
  for(const completed of [false,true]){
    const [event]=codexEventsFromLine(JSON.stringify({type:"item.updated",item:{id:"x",type:"todo_list",items:[{text:"编译",completed}]}}));
    next=applyAgentEvent(next,event!);
  }
  expect(activityFor(next).tasks).toMatchObject([{phase:"done",title:"编译"}]);
});

it("filters the board by participant and status and displays the evidence",()=>{
  render(<ActivityList state={state} progress={{phase:"working",index:1,running:[1],done:[0],steps:[
    {name:"开发",task:"处理接口",files:["api.ts"],result:"完成改动",review:"需要边界测试",startedAt:1000,finishedAt:4000},
    {name:"测试",from:"开发",task:"求助：测试边界",startedAt:Date.now()},
    {name:"部署",task:"上线检查"}
  ]}}/>);
  const board=within(screen.getByRole("region",{name:"协作看板"}));
  fireEvent.change(board.getByLabelText("按成员筛选"),{target:{value:"开发"}});
  expect(board.queryByText("上线检查")).toBeNull();
  expect(board.getByText("开发 → 测试")).toBeVisible();
  fireEvent.click(board.getByRole("button",{name:"已完成 1"}));
  expect(board.queryByText("开发 → 测试")).toBeNull();
  expect(board.getByText("3 秒")).toBeVisible();
  fireEvent.click(board.getByText("处理接口"));
  expect(board.getByText(/api.ts/)).toHaveTextContent("需要边界测试");
});
