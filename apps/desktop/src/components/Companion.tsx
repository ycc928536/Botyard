import "./polish.css";
import {useEffect,useRef,useState} from "react";
import type {RunState} from "../types/app";

export const channelName="botyard.companion.v1";
const SEND_TIMEOUT_MS=10_000;

export function Companion(){
  const [id]=useState(()=>crypto.randomUUID());
  const [state,setState]=useState<{title:string;messages:string[];status:RunState["status"];busy:boolean}>();
  const [value,type]=useState("");
  const [notice,say]=useState("");
  const channel=useRef<BroadcastChannel|null>(null);
  const sendTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const bottom=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const bus=channel.current=new BroadcastChannel(channelName);
    bus.onmessage=e=>{
      const data=e.data;
      if(!data||typeof data!=="object"||data.id!==id)return;
      if(data.state)setState(data.state);
      if(data.ack){clearTimeout(sendTimer.current);type("");say("")}
      if(data.error){clearTimeout(sendTimer.current);say(String(data.error))}
    };
    const poll=()=>bus.postMessage({id});
    const onBeforeUnload=()=>bus.postMessage({id,bye:true});
    window.addEventListener("beforeunload",onBeforeUnload);
    poll();const timer=setInterval(poll,1100);
    return ()=>{
      clearInterval(timer);
      clearTimeout(sendTimer.current);
      window.removeEventListener("beforeunload",onBeforeUnload);
      try{bus.postMessage({id,bye:true})}catch{}
      bus.close();
    };
  },[id]);
  useEffect(()=>bottom.current?.scrollIntoView(),[state?.messages.at(-1)]);
  const canSend=Boolean(state&&!state.busy&&value.trim()&&notice!=="发送中");
  function submit(){
    if(!canSend)return;
    say("发送中");
    clearTimeout(sendTimer.current);
    sendTimer.current=setTimeout(()=>say("主窗口未响应，请重试"),SEND_TIMEOUT_MS);
    channel.current?.postMessage({id,prompt:value.trim()});
  }
  return <main className="companion"><header>{state?.title||"连接主窗口…"} · {state?.busy?"正在处理":"对话"}</header>
    <section>{state?.messages.map((text,i)=><p key={i}>{text}</p>)}<div ref={bottom}/></section>
    <textarea autoFocus value={value} placeholder="在此会话继续提问（Enter 发送，Shift+Enter 换行）"
      onChange={e=>type(e.target.value)}
      onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();submit()}}}/>
    <footer>{notice}<button type="button" disabled={!canSend} onClick={submit}>发送</button></footer></main>
}
