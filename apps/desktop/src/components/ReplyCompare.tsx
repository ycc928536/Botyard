import {useEffect,useRef,useState} from "react";
import type {TranscriptItem} from "../types/app";
import {isApprovalMessage} from "../utils/markdown";

export function ReplyCompare({messages,index,close,jump}:{
  messages:TranscriptItem[]; index:number;close:()=>void;jump:(i:number)=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const replies=messages.map((m,i)=>({m,i})).filter(({m})=>
    (!m.tone||m.tone==="normal")&&!m.tool&&!m.approval&&m.text.trim()&&!isApprovalMessage(m.text));
  const [pair,setPair]=useState(()=>[index,replies.find(r=>r.i>index)?.i??replies.filter(r=>r.i<index).pop()?.i??-1]);
  useEffect(()=>{
    const el=dialog.current;
    if(!el)return;
    if(!el.open)el.showModal();
    return ()=>{if(el.open)el.close()};
  },[]);
  return <dialog ref={dialog} className="agency-dialog compare-dialog" aria-label="回复对比" onCancel={close} onKeyDown={e=>e.stopPropagation()}>
    <header><strong>回复对比</strong><button type="button" onClick={close}>关闭</button></header>
    <div>{pair.map((id,n)=><article key={n}>
      <select aria-label={n?"右侧回复":"左侧回复"} value={id} onChange={e=>{
        const next=Number(e.target.value);
        setPair(n?[pair[0],next]:[next,pair[1]]);
      }}>
        {id<0&&<option value="-1">暂无其他回复</option>}
        {replies.map(({i,m})=><option value={i} key={m.id} disabled={pair[1-n]===i}>
          #{i+1} {m.author} {m.text.slice(0,45)}
        </option>)}
      </select>
      {id>=0&&<><button type="button" onClick={()=>{close();jump(id)}}>定位原文</button><pre>{messages[id]?.text}</pre></>}
    </article>)}</div>
  </dialog>;
}
