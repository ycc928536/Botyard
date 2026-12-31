import type {RunState} from "../types/app";
import {webTarget} from "./webTarget";

export function operation(run:RunState) {
  const live=[];
  for(let i=run.transcript.length-1;i>=0;i--){
    const row=run.transcript[i];
    if(row.tone==="user")break;
    if(row.tool?.status==="running")live.push(row.tool);
  }
  const files=new Set<string>();
  for(const call of live){
    if(call.target && /^(edit|write|multiedit|notebookedit|apply_patch)$/i.test(call.name))files.add(call.target);
  }
  const tool=live[0];
  const label=!tool?"运行中":files.size?"修改文件":/read/i.test(tool.name)?"读取文件":
    /bash|shell|command|terminal/i.test(tool.name)?"执行命令":/webfetch/i.test(tool.name)?"访问网页":
    /grep|glob|search/i.test(tool.name)?"搜索中":tool.name.slice(0,12);
  const site=tool?.name==="WebFetch"?webTarget(tool.name,tool.target)?.host:undefined;
  const detail=[site||label,...files,
    ...run.changedFiles.filter(f=>!files.has(f.path)).slice(0,8).map(f=>"本轮变更 · "+f.path)].join("\n");
  return {label,detail};
}
