import { useEffect, useRef } from "react";
import type { RunState } from "../types/app";
import type { Bot } from "../utils/bots";
import type { TeamProgress } from "./TeamPanel";
import { ActivityList } from "./ActivityMenu";
import { BotItemsTab, type BotItemsTabProps } from "./BotItemsTab";
import { BotMemoryEditor } from "./BotMemoryEditor";
import { BotSettingsTab, type SettingsProps } from "./BotSettingsTab";
import { XIcon } from "./Icons";
import "./sidePanel.css";

const labels = {activity:"活动", items:"待办", memory:"记忆", settings:"设置"};
export type PanelTab = keyof typeof labels;
export function loadPanel(): {open:boolean;tab:PanelTab} {
  try {
    const data=JSON.parse(localStorage.getItem("am.sidePanel") ?? "null");
    if (typeof data?.open==="boolean" && Object.keys(labels).includes(data.tab)) return data;
  } catch { /* Storage may be unavailable. */ }
  return {open:false,tab:"activity"};
}

type Props = SettingsProps & BotItemsTabProps & {
  bot?:Bot;
  tab:PanelTab;
  state:RunState;
  progress?:TeamProgress;
  onMemoryChange:()=>void;
  /** false keeps the current tab; a Promise means the user is being asked first. */
  onTab:(tab:PanelTab)=>boolean|Promise<boolean>;
  onClose:()=>void;
};

export function SidePanel({bot,tab,state,progress,items,disabled,onReply,onTab,onClose,onMemoryChange,...settings}:Props) {
  const tabs:PanelTab[]=["activity"];
  if(bot) {
    if(!bot.builtin) tabs.push("items");
    if(!bot.builtin || bot.firstRunDone) tabs.push("memory");
    tabs.push("settings");
  }
  const current=tabs.includes(tab) ? tab : "activity";
  const count=items.filter(item=>item.status==="needs_you").length;
  const mask=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    function escape(event:KeyboardEvent) {
      if(event.key==="Escape" && !event.defaultPrevented && mask.current?.offsetWidth &&
        !document.querySelector('dialog[open],[role="dialog"]')) onClose();
    }
    window.addEventListener("keydown",escape);
    return ()=>window.removeEventListener("keydown",escape);
  },[onClose]);

  return <>
    <button ref={mask} className="panel-mask" aria-label="收起抽屉" tabIndex={-1} onClick={onClose}/>
    <aside className="side-panel" aria-label="右侧面板">
      <header>
        {tabs.length===1 ? <h2>子任务与进程</h2> : <div role="tablist" aria-label="会话信息">
          {tabs.map((key,index)=><button key={key} role="tab" id={"side-"+key} aria-selected={current===key}
            aria-controls="side-content" tabIndex={current===key ? 0 : -1} onClick={()=>onTab(key)}
            onKeyDown={event=>{
              const direction=event.key==="ArrowRight" ? 1 : event.key==="ArrowLeft" ? -1 : 0;
              if(!direction) return;
              event.preventDefault();
              const next=tabs[(index+direction+tabs.length)%tabs.length];
              const focus=(ok:boolean)=>{ if(ok) document.getElementById("side-"+next)?.focus(); };
              const answer=onTab(next);
              if(typeof answer==="boolean") focus(answer);
              else void answer.then(focus);
            }}>
            {labels[key]}{key==="items" && !!count && <b className="bot-badge">{count}</b>}
          </button>)}
        </div>}
        <button aria-label="关闭右侧面板" onClick={onClose}><XIcon size={16}/></button>
      </header>
      <div role="tabpanel" id="side-content" aria-labelledby={tabs.length===1 ? undefined : "side-"+current} aria-label={tabs.length===1 ? "子任务与进程" : undefined} key={current}>
        {current==="activity" && <ActivityList state={state} progress={progress}/>}
        {current==="items" && <BotItemsTab items={items} disabled={disabled} onReply={onReply}/>}
        {bot && current==="memory" && <div className="bot-home"><BotMemoryEditor botId={bot.id} memory={bot.memory} onChange={onMemoryChange}/></div>}
        {bot && current==="settings" && <BotSettingsTab {...settings} bot={bot} disabled={state.status==="running" || state.status==="queued"}/>}
      </div>
    </aside>
  </>;
}
