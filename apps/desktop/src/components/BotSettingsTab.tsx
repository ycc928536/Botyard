import { BotCapabilities } from "./BotCapabilities";
import { useState, useEffect } from "react";
import type { Bot } from "../utils/bots";
import type { RunSettings } from "../types/app";
import type { AgentClient } from "../services/agentClient";
import { BotSkillsField } from "./BotSkillsField";
import { BotIdentityFields } from "./BotIdentityFields";
import { BotPolicyFields } from "./BotPolicyFields";
import "./botSettingsTab.css";

export type SettingsProps = {
  cwd?: string;
  bots:Bot[];
  settings:RunSettings;
  client:AgentClient;
  onSave:(bot:Bot)=>Promise<void>;
  onCreate:(bot:Bot)=>Promise<void>;
  onDelete:(id:string)=>Promise<void>;
  onDirty:(value:boolean)=>void;
};

function copyBot(bot:Bot,bots:Bot[]):Bot {
  const base = bot.name + " 副本";
  let name = base;
  for (let n=2; bots.some(b=>b.name.toLowerCase()===name.toLowerCase()); n++) name = base+" "+n;
  return {...bot, id:"bot-"+crypto.randomUUID().slice(0,8), name, home:undefined,
    createdAt:undefined, builtin:false, firstRunDone:false};
}

export function BotSettingsTab({ bot,bots,settings,client,cwd,disabled,onSave,onCreate,onDelete,onDirty }:SettingsProps & {bot:Bot;disabled:boolean}) {
  const [edits,setEdits]=useState<Bot>();
  const [confirmDelete,setConfirmDelete]=useState(false);
  const [error,setError]=useState("");
  const [saving,setSaving]=useState(false);
  const draft=edits ?? bot;
  const name=draft.name.trim();
  const duplicate=bots.some(b=>b.id!==bot.id && b.name.toLowerCase()===name.toLowerCase());
  const dirty=!!edits && JSON.stringify(edits)!==JSON.stringify(bot);
  useEffect(()=>{ onDirty(dirty); return ()=>onDirty(false); },[dirty,onDirty]);

  async function persist(change:()=>Promise<void>) {
    if (saving || disabled) return;
    setSaving(true);
    setError("");
    try {
      await change();
      setEdits(undefined);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "无法保存 Bot，请检查本地存储空间。");
    } finally { setSaving(false); }
  }

  const valid=dirty && !!name && !duplicate && !!draft.instructions.trim() && !confirmDelete;
  return <div className="bot-picker">
    {disabled && <p role="status">运行结束后才能修改</p>}
    <form onSubmit={event=>{
      event.preventDefault();
      if(valid) void persist(()=>onSave({...draft,name,instructions:draft.instructions.trim(),memory:bot.memory,firstRunDone:bot.firstRunDone}));
    }}>
      <fieldset disabled={disabled || saving}>
        {bot.builtin ? <strong>{bot.name} · 运行配置</strong> :
          <BotIdentityFields draft={draft} setDraft={setEdits} duplicate={duplicate}/>}
        <BotCapabilities bot={draft} settings={settings} cwd={cwd} client={client}/>
        <BotPolicyFields bot={draft} settings={settings} update={setEdits}/>
        <BotSkillsField bot={draft} skillsMode={settings.skillsMode} client={client} cwd={draft.projectPath} update={setEdits}/>
        <p>保存后从下一次运行开始生效。</p>
        {error && <span role="alert">{error}</span>}
        <div className="bot-actions">
          {confirmDelete ? <>
            <span>删除后无法恢复。</span>
            <button type="button" onClick={()=>setConfirmDelete(false)}>取消</button>
            <button type="button" className="bot-danger" onClick={()=>void persist(()=>onDelete(bot.id))}>确认删除</button>
          </> : <>
            {bot.builtin ? <button type="button" onClick={()=>void persist(()=>onCreate(copyBot(draft,bots)))}>复制</button>
              : <button type="button" className="bot-danger" onClick={()=>setConfirmDelete(true)}>删除</button>}
            <button type="submit" className="bot-primary" disabled={!valid}>保存</button>
          </>}
        </div>
      </fieldset>
    </form>
  </div>;
}
