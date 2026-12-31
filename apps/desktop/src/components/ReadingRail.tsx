import {memo,useEffect,useMemo,useState,type RefObject} from "react";
import {invoke} from "@tauri-apps/api/core";
import {Reader} from "./ReadingTools";
import type {RunState} from "../types/app";

export const ReadingRail=memo(function ReadingRail({run,scroll,jump,cwd}:{run:RunState;scroll:RefObject<HTMLElement|null>;jump:(i:number)=>void;cwd?:string}){
  const [current,setCurrent]=useState(-1);
  const [view,setView]=useState(false);
  const [preview,show]=useState<{x:number;y:number;text:string}>();
  const rows=useMemo(()=>run.transcript.map((m,i)=>({m,i})),[run.transcript]);
  const prompts=useMemo(()=>rows.filter(r=>r.m.tone==="user"),[rows]);
  const tools=useMemo(()=>rows.filter(r=>r.m.tool),[rows]);
  useEffect(()=>{
    const el=scroll.current;if(!el)return;
    let raf=0;
    function moved(){
      cancelAnimationFrame(raf);
      raf=requestAnimationFrame(()=>{
        if(!el)return;
        const top=el.getBoundingClientRect().top;
        let id=-1;
        for(const row of el.querySelectorAll<HTMLElement>(".user[data-message-index]")){
          if(row.getBoundingClientRect().bottom>top)break;
          id=Number(row.dataset.messageIndex);
        }
        setCurrent(prev=>prev===id?prev:id);
      });
    }
    el.addEventListener("scroll",moved,{passive:true});
    moved();
    return ()=>{el.removeEventListener("scroll",moved);cancelAnimationFrame(raf)};
  },[scroll,prompts.length]);
  useEffect(()=>{
    const el=scroll.current;if(!el)return;
    let timer=0,source:HTMLElement|null=null;
    function hover(e:MouseEvent){
      const link=(e.target as HTMLElement).closest<HTMLElement>("[data-reveal-file]");
      if(source===link)return;
      source=link;clearTimeout(timer);show(undefined);
      if(!link||!cwd)return;
      timer=window.setTimeout(async()=>{
        try{
          const text=await invoke<string>("peek_file",{cwd,path:link.dataset.revealFile});
          if(source===link)show({x:Math.max(8,Math.min(innerWidth-415,e.clientX)),y:Math.min(innerHeight-225,e.clientY+18),text});
        }catch{/* Unavailable files keep their regular click action. */}
      },420);
    }
    function leave(){clearTimeout(timer);source=null;show(undefined)}
    el.addEventListener("mouseover",hover);el.addEventListener("mouseleave",leave);
    return ()=>{el.removeEventListener("mouseover",hover);el.removeEventListener("mouseleave",leave);clearTimeout(timer);source=null};
  },[scroll,cwd]);
  const seen=new Map<string,number>();
  const actors=useMemo(()=>[...new Set(rows.map(({m})=>m.tool?.worker||m.author).filter(Boolean))],[rows]);
  const timed=view?tools.map(({m})=>({actor:m.tool?.worker||m.author||"主会话",call:m.tool!})).filter(x=>x.call.startedAt):[];
  const begin=timed.reduce((a,x)=>Math.min(a,x.call.startedAt!),Infinity);
  const end=timed.reduce((a,x)=>Math.max(a,x.call.endedAt??x.call.startedAt!),begin+1);
  return <>
    {current>=0&&rows[current]&&<button type="button" className="pinned-question" onClick={()=>jump(current)}>{rows[current].m.text.slice(0,120)}</button>}
    {preview&&<pre className="hover-file" style={{top:preview.y,left:preview.x}}>{preview.text}</pre>}
    {prompts.length>1&&<nav className="question-rail" aria-label="消息导航轴">
      {prompts.map(({m,i},n)=><button type="button" key={m.id} title={m.text.slice(0,180)} aria-label={"定位提问 "+(n+1)}
        aria-current={i===current} onClick={()=>jump(i)}/>)}
    </nav>}
    {(tools.length>0||actors.length>1)&&<button type="button" className="timeline-launch" title="执行时间线" aria-label="执行时间线" onClick={()=>setView(true)}>≣</button>}
    {view&&<Reader title="执行时间线" close={()=>setView(false)}>
      {actors.length>1&&<div className="lanes">{actors.map(a=><span key={a}>{a} · {tools.filter(({m})=>(m.tool?.worker||m.author)===a).length} 次调用</span>)}</div>}
      {[...new Set(timed.map(t=>t.actor))].map(actor=><div className="lane-row" key={actor}><small>{actor}</small><div className="lane-track">
        {timed.filter(t=>t.actor===actor).map(({call},i)=><i key={i} data-error={call.status==="error"} title={call.name} style={{
          left:(call.startedAt!-begin)/(end-begin)*100+"%",width:Math.max(0,((call.endedAt??end)-call.startedAt!)/(end-begin)*100)+"%"}}/>)}
      </div></div>)}
      <p>本轮变更 {run.changedFiles.length} 个文件</p>
      {run.changedFiles.map(f=><div key={f.path}>{f.path}　+{f.plus} −{f.minus}</div>)}
      <ol>{tools.map(({m,i})=>{
        const t=m.tool!,key=JSON.stringify([t.name,t.target]),count=(seen.get(key)??0)+1;
        seen.set(key,count);
        const ms=t.startedAt?(t.endedAt??Date.now())-t.startedAt:0;
        return <li key={m.id}><button type="button" onClick={()=>{setView(false);jump(i)}}>{t.startedAt&&new Date(t.startedAt).toLocaleTimeString()} {t.worker||m.author} · {t.name}
          {ms>0&&" "+(ms/1000).toFixed(1)+"s"} {ms>=10000&&"慢请求"} {t.target&&count>1&&"重复 ×"+count} {t.status==="error"?"失败":t.status==="running"?(run.status==="running"?"运行中":"已中断"):"完成"}</button></li>;
      })}</ol>
    </Reader>}
  </>;
});
