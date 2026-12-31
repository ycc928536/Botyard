import {useState} from "react";
import type {ThreadItem} from "../types/app";
import {Reader} from "./ReadingTools";
import {confirmAction} from "../utils/confirm";

type Layout={groups:Record<string,string>;archived?:string[]};
export function SessionManager({rows,blocked,layout,save,remove,removeMany,close}:{
  rows:ThreadItem[];blocked:string[];layout:Layout;save:(patch:Layout)=>void;
  remove?:(id:string)=>void;removeMany?:(ids:string[])=>void;close:()=>void
}){
  const [selected,select]=useState<string[]>([]);
  const [group,setGroup]=useState("");
  const [archived,view]=useState(false);
  const hidden=new Set(layout.archived);
  const allowed=selected.filter(id=>!blocked.includes(id));
  const start=new Date();start.setHours(0,0,0,0);
  const date=(t:ThreadItem)=>Math.ceil((+start-(t.updatedAt||0))/86400000);
  const byDay=["今天","昨天","最近七天","更早"];
  const visible=rows.filter(t=>hidden.has(t.id)===archived).sort((a,b)=>(b.updatedAt??0)-(a.updatedAt??0));
  return <Reader title="管理会话" close={close}>
    <div className="reading-bar">
      <button type="button" onClick={()=>{select([]);view(!archived)}}>{archived?"返回会话":"已归档"}</button>
      <input aria-label="批量分组" placeholder="分组名" value={group} onChange={e=>setGroup(e.target.value)} maxLength={32}/>
      <button type="button" disabled={!allowed.length} onClick={()=>{
        const groups={...layout.groups};
        for(const id of allowed)if(group.trim())groups[id]=group.trim();else delete groups[id];
        save({...layout,groups});select([]);
      }}>{group.trim()?"移入分组":"取消分组"}</button>
      <button type="button" disabled={!allowed.length} onClick={()=>{
        for(const id of allowed)if(archived)hidden.delete(id);else hidden.add(id);
        save({...layout,archived:[...hidden]});select([]);
      }}>{archived?"恢复":"归档"}</button>
      <button type="button" disabled={!allowed.length||(!remove&&!removeMany)} onClick={async()=>{
        if(!await confirmAction("永久删除选中的 "+allowed.length+" 个会话及聊天记录？"))return;
        if(removeMany) removeMany(allowed);
        else for(const id of allowed)remove?.(id);
        select([]);
      }}>删除选中 ({allowed.length})</button>
    </div>
    <small>当前会话和有待处理任务的会话不可批量操作。</small>
    {byDay.map((day,i)=>{
      const list=visible.filter(t=>{const d=date(t);return i===(d<=0?0:d===1?1:d<7?2:3)});
      return list.length>0&&<section key={day}><strong>{day}</strong>
        {list.map(t=><label key={t.id}><input type="checkbox" disabled={blocked.includes(t.id)} checked={selected.includes(t.id)}
          onChange={e=>select(e.target.checked?[...selected,t.id]:selected.filter(x=>x!==t.id))}/> {t.title}　<small>{layout.groups[t.id]}</small></label>)}</section>;
    })}
  </Reader>;
}
