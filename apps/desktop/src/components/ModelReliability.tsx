import {useEffect, useRef, useState} from "react";
import {createAgentClient, type AgentClient} from "../services/agentClient";
import {canBackUp, endpointProblem, probeModel, type ProbeResult} from "../services/modelReliability";
import type {ModelProfile} from "../types/app";
import type {ProfileDraft} from "./settings/shared";

// Probes have their own sidecar so cancelling a stalled probe cannot interrupt a conversation.
let probeClient:AgentClient|undefined;

export function ModelReliability({draft,profiles,editing,select,disabled}:{
  draft:ProfileDraft; profiles:ModelProfile[]; editing?:string; select:(id:string)=>void; disabled?:boolean
}) {
  const [result,setResult]=useState<ProbeResult>();
  const [busy,setBusy]=useState(false);
  const current=useRef<string|undefined>(undefined);
  useEffect(()=>{
    setResult(undefined);
    setBusy(false);
    return ()=>{
      const id=current.current;
      current.current=undefined;
      if (id) void probeClient?.cancel?.(id).catch(()=>undefined);
    };
  },[draft.apiKey,draft.baseUrl,draft.model]);

  async function check() {
    if (current.current) return;
    const id="probe-"+crypto.randomUUID();
    current.current=id;
    setBusy(true);
    setResult(undefined);
    const response=await probeModel(probeClient??=createAgentClient(),draft,id);
    if(current.current!==id) return;
    current.current=undefined;
    setBusy(false);
    setResult(response);
  }

  const targets=profiles.filter(p=>p.id!==editing);
  const target=targets.find(p=>p.id===draft.failoverId);
  const invalid=target && !canBackUp(target);
  const changed=profiles.some(p=>p.id===editing && (p.baseUrl!==draft.baseUrl.trim() || p.model!==draft.model.trim()));
  const incoming=changed ? profiles.filter(p=>p.failoverId===editing) : [];
  return <div className="model-reliability">
    <div className="model-probe">
      <button type="button" disabled={disabled||busy} onClick={()=>void check()}>{busy?"检测中…":"测试连接"}</button>
      <small role="status" data-ok={result?.ok}>{result?.text ?? (busy?"仅测试主模型，最长等待 20 秒":"发送一条简短测试消息，可能产生少量费用")}</small>
    </div>
    <label className="add-profile-field">
      <span>故障时切换到</span>
      <select value={draft.failoverId??""} disabled={disabled} onChange={e=>select(e.target.value)}>
        <option value="">关闭自动切换</option>
        {targets.map(p=><option key={p.id} value={p.id} disabled={!canBackUp(p)}>
          {p.name || p.model || "未命名"} · {p.model || "默认模型"} · {p.baseUrl || "默认端点"}{!canBackUp(p)?"（配置不完整）":""}
        </option>)}
      </select>
    </label>
    <small>{invalid ? "备用配置暂不可用，"+(endpointProblem(target) || "请填写明确的 API 地址") :
      target ? "主模型在输出或调用工具前失败时，任务和相关上下文将发送到该服务。每次请求最多切换一次，可能额外计费。" :
      "可选用已填写地址、模型 ID 和密钥的其他 SDK 配置。"}</small>
    {incoming.length>0 && <small>修改地址或模型后，将解除 {incoming.map(p=>p.name||p.model).join("、")} 对本配置的备用绑定。</small>}
  </div>;
}
