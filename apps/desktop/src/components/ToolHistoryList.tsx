import { useState } from "react";
import type { TranscriptItem } from "../types/app";
import { webTarget } from "../utils/webTarget";
import { ToolCallRow } from "./ToolCallRow";
import { TranscriptMessage } from "./TranscriptMessage";

export function ToolHistoryList({messages, start, active, focusIndex, retryWeb}: {
  messages: TranscriptItem[]; start: number; active: boolean; focusIndex?: number; retryWeb?: (url:string) => void;
}) {
  const [expand,toggle]=useState<{value:boolean}>();
  const [filter, setFilter] = useState("全部");
  const [bySite, setBySite] = useState(true);
  const entries = messages.map((message,i) => {
    const call = message.tool;
    const host = call?.name.toLowerCase() === "webfetch" ? webTarget(call.name,call.target)?.host : undefined;
    return { message, host, index: start+i };
  });
  const repeated = new Set<string>();
  const sites = new Set<string>();
  for (const {host} of entries) if (host) {
    if (sites.has(host)) repeated.add(host);
    sites.add(host);
  }
  const groups = new Map<string | number, typeof entries>();
  for (const item of entries) {
    const status = item.message.tool?.status;
    if (filter === "失败" && status !== "error") continue;
    if (filter === "运行中" && (!active || status !== "running")) continue;
    const key = bySite && item.host && repeated.has(item.host) ? item.host : item.index;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(item);
  }
  return <>
    {entries.length > 1 && <div className="tool-filters">
      {["全部","运行中","失败"].map(label => <button type="button" key={label} aria-pressed={label === filter}
        onClick={() => setFilter(label)}>{label}</button>)}
      <button type="button" onClick={()=>{setBySite(false);toggle({value:true})}}>全部展开</button>
      <button type="button" onClick={()=>toggle({value:false})}>全部折叠</button>
      {!!repeated.size && <button type="button" aria-pressed={bySite} onClick={() => setBySite(!bySite)}>按网站分组</button>}
    </div>}
    {!groups.size && <small>没有符合条件的操作</small>}
    {[...groups].map(([key, rows]) => {
      const children = rows.map(({message,index}) => message.tool
        ? <ToolCallRow expand={expand} key={message.id} call={message.tool} active={active} index={index} retryWeb={retryWeb}/>
        : <TranscriptMessage key={message.id} message={message} index={index} />);
      if (typeof key !== "string" || rows.length === 1) return children;
      const failed = rows.filter(r => r.message.tool?.status === "error").length;
      return <details key={key} className="tool-site" open={rows.some(r => r.index === focusIndex) || undefined}>
        <summary>{key} · {rows.length} 次访问{failed > 0 && <strong> · {failed} 次失败</strong>}</summary>
        {children}
      </details>;
    })}
  </>;
}
