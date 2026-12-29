import { useEffect, useMemo, useRef, useState } from "react";

import { activityFor, labels, type Activity } from "../utils/activity";
import { getStatusLabel } from "../utils/misc";
import type { RunState } from "../types/app";
import type { TeamProgress } from "./TeamPanel";
import { CheckIcon, TasksIcon, ChevronDownIcon } from "./Icons";
import "./activityMenu.css";

function elapsed(start:number, now:number) {
  const seconds=Math.max(0, Math.floor((now-start)/1000));
  return seconds<60 ? seconds+" 秒" : Math.floor(seconds/60)+" 分 "+seconds%60+" 秒";
}

function Section({title,items,now}:{title:string;items:Activity[];now:number}) {
  if (!items.length) return null;
  return <section className="activity-section">
    <h4>{title}<span>{items.length}</span></h4>
    {items.map(item => {
      const line = <><span className="activity-icon" aria-hidden>{item.phase==="done" && <CheckIcon size={12}/>}</span>
        <span className="activity-copy">{item.title}
          {item.worker && <small>{item.from && item.from+" → "}{item.worker}</small>}
        </span>
        <span className="activity-phase">{labels[item.phase]}
          {item.start && (item.end || item.phase==="running") && <small>{elapsed(item.start,item.end ?? now)}</small>}
        </span></>;
      return item.detail ? <details key={item.id} data-phase={item.phase}>
        <summary className="activity-line">{line}</summary>
        <pre>{item.detail}</pre>
      </details> : <div key={item.id} className="activity-line" data-phase={item.phase}>{line}</div>;
    })}
  </section>;
}

function TeamBoard({steps,now}:{steps:Activity[];now:number}) {
  const [person,setPerson]=useState("");
  const [status,setStatus]=useState("");
  const names=[...new Set(steps.flatMap(step=>step.worker ? [step.worker] : []))];
  if (!steps.length) return null;
  const selected=names.includes(person) ? person : "";
  const visible=steps.filter(step=>!selected || step.worker===selected || step.from===selected);
  const filters=[
    {name:"全部",value:"",items:visible},
    {name:"执行中",value:"running",items:visible.filter(s=>s.phase==="running")},
    {name:"待执行",value:"pending",items:visible.filter(s=>s.phase==="pending")},
    {name:"已完成",value:"done",items:visible.filter(s=>s.phase==="done")},
    {name:"异常",value:"error",items:visible.filter(s=>s.phase==="error" || s.phase==="stopped")}
  ];
  const current=filters.find(f=>f.value===status && f.items.length) ?? filters[0];
  const priority={running:0,error:1,pending:2,stopped:3,done:4};
  const rows=[...current.items].sort((a,b)=>priority[a.phase]-priority[b.phase]);
  return <section className="team-board" aria-label="协作看板">
    <div className="team-board-head"><strong>协作看板</strong>
      <select aria-label="按成员筛选" value={selected} onChange={event=>{setPerson(event.target.value);setStatus("");}}>
        <option value="">全部成员</option>
        {names.map(name=><option key={name}>{name}</option>)}
      </select>
    </div>
    <div className="team-board-filters">
      {filters.filter(f=>f.items.length).map(f=><button key={f.value} type="button"
        aria-pressed={current===f} onClick={()=>setStatus(f.value)}>{f.name} {f.items.length}</button>)}
    </div>
    <Section title="群聊分工" items={rows} now={now}/>
  </section>;
}

type ActivityProps = {state:RunState; progress?:TeamProgress};

function useActivity({state,progress}:ActivityProps) {
  const {tasks,steps,processes}=useMemo(()=>activityFor(state,progress),[state,progress]);
  const units=tasks.length ? tasks : steps;
  const count=units.filter(item=>item.phase==="done").length;
  const active=processes.filter(item=>item.phase==="running");
  const past=processes.filter(item=>item.phase!=="running");
  const total=units.length;
  return {tasks,steps,processes,count,active,past,total};
}

type MenuProps = ActivityProps & {open:boolean; onToggle:()=>void; needs?:number;
  /** Plain chats and group chats: show the list in a small popover instead of toggling the side panel. */
  popover?:boolean};

export function ActivityMenu({open,onToggle,needs,popover,...props}:MenuProps) {
  const [shown,setShown]=useState(false);
  const root=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!popover || !shown) return;
    const away=(event:MouseEvent)=>{ if(!root.current?.contains(event.target as Node)) setShown(false); };
    const escape=(event:KeyboardEvent)=>{ if(event.key==="Escape") setShown(false); };
    document.addEventListener("mousedown",away);
    document.addEventListener("keydown",escape);
    return ()=>{document.removeEventListener("mousedown",away); document.removeEventListener("keydown",escape);};
  },[popover,shown]);
  const trigger=<ActivityTrigger {...props} needs={needs} open={popover ? shown : open}
    onToggle={popover ? ()=>setShown(value=>!value) : onToggle}/>;
  if(!popover) return trigger;
  return <div className="activity-menu" ref={root}>
    {trigger}
    {shown && <div className="activity-popover" role="dialog" aria-label="子任务与进程">
      <h2>子任务与进程</h2>
      <ActivityList state={props.state} progress={props.progress}/>
    </div>}
  </div>;
}

function ActivityTrigger({open,onToggle,needs,...props}:ActivityProps & {open:boolean; onToggle:()=>void; needs?:number}) {
  const {total,count,active}=useActivity(props);
  const {state}=props;
  return (
    <button className="activity-trigger" type="button" title="子任务与进程"
      aria-expanded={open} aria-label="子任务与进程" onClick={onToggle}>
      <TasksIcon size={16}/><span className="activity-label">子任务与进程</span>
      <span className="activity-status">{state.status==="idle" ? "子任务" : getStatusLabel(state.status)}</span>
      {total>0 ? <b>{count}/{total}</b> : active.length>0 && <b>{active.length}</b>}
      {!!needs && <i className="activity-needs" role="img" aria-label={needs+" 个需要你"} title={needs+" 个需要你"}/>}
      <ChevronDownIcon size={12}/>
    </button>
  );
}

export function ActivityList({state,progress}:ActivityProps) {
  const {tasks,steps,processes,count,active,past,total}=useActivity({state,progress});
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    if (state.status!=="running") return;
    setNow(Date.now());
    const timer=setInterval(()=>setNow(Date.now()),1000);
    return ()=>clearInterval(timer);
  },[state.status]);
  return <div className="activity-panel">
      {!!total && <div className="activity-meter">
        <span>{tasks.length ? "子任务" : "群聊分工"} · 已完成 {count} / {total}</span>
        <progress value={count} max={total}/>
      </div>}
      <div className="activity-scroll">
        {state.pendingApprovalId && <p>等待确认 · {state.pendingApprovalToolName}</p>}
        {progress?.phase==="waiting" && <p>正在等待你确认分工</p>}
        <Section title="正在执行" items={active} now={now}/>
        <TeamBoard steps={steps} now={now}/>
        <Section title="子任务" items={tasks} now={now}/>
        <Section title="已结束的后台活动" items={past} now={now}/>
        {!total && !processes.length && (state.status==="running"
          ? <p>正在等待模型上报子任务或工具活动。</p>
          : <div className="activity-empty"><TasksIcon size={22}/>
              <strong>本轮暂无子任务或运行中的进程。</strong>
              <span>子任务和后台进程会在运行时出现在这里。</span></div>)}
      </div>
  </div>;
}
