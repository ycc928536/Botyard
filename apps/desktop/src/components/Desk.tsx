import {loadUsageRecords} from "../utils/usageStats";
import {openExternal} from "../utils/openExternal";
import { useEffect,useMemo,useRef,useState } from "react";
import type {WorkspaceState} from "../types/app";
import {memoryKey,memoryFor,reports,backupKey,recentSpend} from "../utils/workspaceExtras";

export function Desk({page,state,cwd,close,jump,team,schedule,restore,snapshot,auto,setAuto}:{
  page:string; state:WorkspaceState; cwd?:string; close:()=>void; jump:(i:number)=>void;
  team:(research:boolean,list:string)=>Promise<void>; schedule:(kind:string,list:string)=>Promise<void>;
  restore:()=>Promise<void>; snapshot:()=>unknown; auto:boolean; setAuto:(v:boolean)=>void;
}){
  const ref=useRef<HTMLDialogElement>(null);
  const thread=state.activeThreadId;
  const messages=state.runStateByThread[thread]?.transcript ?? [];
  const key="botyard.marks:"+thread;
  const [marks,setMarks]=useState<string[]>(()=>{try{return JSON.parse(localStorage.getItem(key) || "[]")}catch{return []}});
  const [filter,setFilter]=useState(page==="消息书签");
  const [query,setQuery]=useState("");
  const [notes,setNotes]=useState(()=>memoryFor(cwd));
  const [watch,setWatch]=useState(()=>localStorage.getItem("botyard.watch")||"");
  const usage=useMemo(()=>page==="模型与预算"?loadUsageRecords():[],[page]);
  const spend=useMemo(()=>recentSpend(usage),[usage]);
  const [notice,setNotice]=useState("");
  const [pending,setPending]=useState(false);
  const [limit,setLimit]=useState(50);
  useEffect(()=>{const dialog=ref.current;if(!dialog)return;if(!dialog.open)dialog.showModal();return ()=>{if(dialog.open)dialog.close()}},[]);
  async function act(fn:()=>unknown){
    setPending(true);
    try{await fn();setNotice("已保存")}catch(e){setNotice("未完成 · "+String(e))}
    finally{setPending(false)}
  }
  const rows=useMemo(()=>{
    const lowered=query.toLowerCase();
    return messages.map((m,i)=>({m,i})).reverse().filter(({m})=>
      (!filter || marks.includes(m.id)) && m.text.toLowerCase().includes(lowered));
  },[messages,filter,marks,query]);
  return <dialog ref={ref} className="agency-dialog desk" aria-label={page} onCancel={close} onKeyDown={e=>e.stopPropagation()}>
    <header><strong>{page}</strong><button type="button" onClick={close}>关闭</button></header>
    {page==="模型与预算" ? <>
      <p>今日已报告 ${spend.usd.toFixed(4)} USD · {spend.unknown} 次费用未知</p>
      <small>仅统计本地最近 1000 条记录。未连接服务商余额接口。提醒不阻止调用。</small>
      <label>每日提醒额度（美元，留空关闭）
        <input type="number" min="0" step="0.01" defaultValue={localStorage.getItem("botyard.dailyUsd")??""}
          onChange={e=>localStorage.setItem("botyard.dailyUsd",e.target.value)}/></label>
      <h3>最近调用</h3>
      {usage.slice(0,12).map(r=><p key={r.id}>{r.model} · {r.failed?"任务失败":"任务完成"} · {new Date(r.timestamp).toLocaleString()}</p>)}
    </> : page==="版本与更新" ? <>
      <p>Botyard 0.1.0 · 本地构建</p>
      <p>新增项目记忆、会话标签、书签、投研任务和逐段审查。</p>
      <button type="button" disabled={pending} onClick={async()=>{
        setPending(true);
        try{
          const res=await fetch("https://api.github.com/repos/ycc928536/Botyard/releases/latest",{credentials:"omit"});
          if(!res.ok)throw Error();
          const data=await res.json();
          setNotice("最新发布 "+data.tag_name+" · "+String(data.body??"").slice(0,1500))
        }catch{setNotice("无法获取公开发布版本，请检查网络或仓库是否已发布。")}
        finally{setPending(false)}
      }}>检查更新</button>
      <button type="button" onClick={()=>void openExternal("https://github.com/ycc928536/Botyard/releases")}>查看发布与下载</button>
    </> : page==="项目记忆" && cwd ? <>
      <p>随此目录的普通会话发送给模型。请勿填写凭证。</p>
      <textarea maxLength={4000} value={notes} placeholder="架构、约定、决策及已知问题" onChange={e=>setNotes(e.target.value)}/>
      <button type="button" onClick={()=>act(()=>localStorage.setItem(memoryKey(cwd),notes))}>保存项目记忆</button>
      <button type="button" disabled={pending} onClick={()=>act(()=>team(false,notes))}>新建自动分工与独立审查群</button>
    </> : page==="投资研究" ? <>
      <p>股票、期货、债券，每行填写市场、代码及观察条件。使用模型的网页工具核查公开数据。</p>
      <textarea placeholder="例如 沪市 600000 日涨跌幅超过 3%" value={watch} onChange={e=>setWatch(e.target.value)}/>
      <button type="button" onClick={()=>act(()=>localStorage.setItem("botyard.watch",watch))}>保存自选</button>
      <button type="button" disabled={pending||!watch.trim()} onClick={()=>act(()=>team(true,watch))}>创建五人投研群</button>
      <p>生成停用的定时任务，在任务中心确认后启用。按当前清单生成，运行时可能产生模型费用。</p>
      {reports.map(kind=><button type="button" disabled={!watch.trim()||pending} key={kind} onClick={()=>act(()=>schedule(kind,watch))}>{kind}</button>)}
    </> : page==="历史备份" ? <>
      <p>在本机保存一份会话正文及草稿，可能包含敏感信息。恢复会覆盖当前会话，不恢复待执行任务或文件。</p>
      <label><input type="checkbox" checked={auto} onChange={e=>setAuto(e.target.checked)}/> 每 30 分钟覆盖历史备份，桌面端另存每日数据库快照（含本机工作区数据）</label>
      <button type="button" onClick={()=>act(snapshot)}>立即备份</button>
      <button type="button" disabled={!localStorage.getItem(backupKey)||pending} onClick={()=>act(restore)}>恢复历史</button>
    </> : <>
      <input autoFocus type="search" aria-label="查找消息" value={query} placeholder="搜索当前对话" onChange={e=>{setLimit(50);setQuery(e.target.value)}}/>
      <button type="button" aria-pressed={filter} onClick={()=>setFilter(!filter)}>只看书签</button> {rows.length} 条
      {rows.slice(0,limit).map(({m,i})=>{
        const pos=m.text.toLowerCase().indexOf(query.toLowerCase());
        return <section key={m.id}><div><button type="button" onClick={()=>{jump(i);close()}}>
          {m.text.slice(Math.max(0,pos-35),pos)}<mark>{m.text.slice(pos,pos+query.length)}</mark>{m.text.slice(pos+query.length,pos+query.length+100)}
        </button><button type="button" aria-label="切换书签" aria-pressed={marks.includes(m.id)} onClick={()=>{
          const next=marks.includes(m.id)?marks.filter(id=>id!==m.id):[...marks,m.id];
          localStorage.setItem(key,JSON.stringify(next));setMarks(next)
        }}>{marks.includes(m.id)?"★":"☆"}</button></div></section>
      })}
      {limit<rows.length && <button type="button" onClick={()=>setLimit(limit+50)}>更多</button>}
    </>}
    {notice && <p role="status">{notice}</p>}
  </dialog>
}
