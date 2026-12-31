import {it,expect} from "vitest";
import {sortedRows} from "./sidebarOrder";
import {operation} from "../utils/liveOperation";
import type {RunState} from "../types/app";

it("sorts by pin, category and saved order without mutating project state",()=>{
  const rows=[{id:"a"},{id:"b"},{id:"c"},{id:"d",pinned:true}];
  const ordered=sortedRows(rows,{groups:{a:"one",b:"two",c:"one"},order:["b","c","a"]});
  expect(ordered.map(x=>x.id)).toEqual(["d","c","a","b"]);
  expect(rows[0].id).toBe("a");
});

it("shows current edits without exposing a command or previous turn",()=>{
  const run={changedFiles:[],transcript:[
    {tool:{status:"running",name:"Edit",target:"old.ts"}},
    {tone:"user",text:"update"},
    {tool:{status:"running",name:"Write",target:"live.ts"}},
    {tool:{status:"running",name:"Bash",target:"private args"}}
  ]} as unknown as RunState;
  expect(operation(run)).toEqual({label:"修改文件",detail:"修改文件\nlive.ts"});
});
