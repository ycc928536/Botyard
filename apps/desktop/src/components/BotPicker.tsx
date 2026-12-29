import { BotIdentityFields } from "./BotIdentityFields";
import { BotSkillsField } from "./BotSkillsField";
import type { AgentClient } from "../services/agentClient";
import type { SkillsMode } from "../types/app";
import { useRef, useState } from "react";
import type { Bot } from "../utils/bots";
import { botFromTemplate, botTemplates } from "../utils/botTemplates";
import { BotAvatar } from "./BotAvatar";
import { CheckIcon, ChevronDownIcon, PlusIcon, SparkleIcon, XIcon } from "./Icons";
import "./botPicker.css";

export type BotPickerProps = {
  label?: string;
  createOnly?: boolean;
  bots: Bot[];
  activeId: string;
  onSelect: (id: string) => void;
  onSave: (bot: Bot) => void | Promise<void>;
  onSettings: (id:string)=>void;
  disabled: boolean;
  client: AgentClient;
  skillsMode: SkillsMode;
  /** Number of "needs you" items per bot id. */
  needsYou?: Record<string, number>;
};

export function BotPicker({ createOnly, bots, activeId, label, onSelect, onSave, disabled, client, skillsMode, needsYou, onSettings }: BotPickerProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<Bot | null>(null);
  const [error, setError] = useState("");
  const active = bots.find(bot => bot.id === activeId);
  const name = draft?.name.trim() ?? "";
  const duplicate = bots.some(bot => bot.id !== draft?.id && bot.name.toLowerCase() === name.toLowerCase());

  function edit(bot: Bot | null) {
    setError("");
    setDraft(bot);
  }

  function createDraft() {
    edit({ id: "", name: "", instructions: "", memory: "", firstRunDone: false });
  }

  async function persist(change: () => void | Promise<void>) {
    try {
      await change();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "无法保存 Bot，请检查本地存储空间。");
    }
  }

  function select(id: string) {
    onSelect(id);
    dialog.current?.close();
  }

  return (
    <>
      {createOnly ? <button type="button" className="sidebar-action-btn" aria-haspopup="dialog"
        onClick={() => { createDraft(); dialog.current?.showModal(); }}>
        <PlusIcon size={15} />新建 Bot
      </button> : <button type="button" className="bot-trigger" disabled={disabled} aria-haspopup="dialog"
        title="切换或管理 Bot" aria-label={`切换 Bot，当前为${active?.name ?? "默认助手"}`}
        onClick={() => { edit(null); dialog.current?.showModal(); }}>
        <SparkleIcon size={15} /><span>{label ?? active?.name ?? "Bot"}</span>{!label && <ChevronDownIcon size={12} />}
      </button>}
      <dialog ref={dialog} className="bot-picker" aria-label="管理 Bot"
        onClick={event => {
          if (event.target === dialog.current) dialog.current?.close();
        }}
        onCancel={event => {
          if (draft && !createOnly) {
            event.preventDefault();
            edit(null);
          }
        }}>
        <div className="bot-picker-shell">
          <div className="bot-header">
            <h2>{draft ? "新建 Bot" : "切换 Bot"}</h2>
            <button type="button" className="bot-close" aria-label="关闭 Bot 管理" onClick={() => dialog.current?.close()}><XIcon size={16} /></button>
          </div>
          {!draft ? (
            <div className="bot-list">
              <p>切换助手后，下一次运行将使用新的会话上下文。</p>
              <button type="button" className="bot-choice" aria-pressed={!active} disabled={disabled} onClick={() => select("")}>
                <span className="bot-avatar bot-avatar-default" aria-hidden="true"><SparkleIcon size={15} /></span>
                <span className="bot-summary">默认助手<span>通用开发与日常协作</span></span>
                {!active && <CheckIcon size={15} />}
              </button>
              {bots.map(bot => (
                <div key={bot.id} className="bot-row">
                  <button type="button" className="bot-choice" aria-pressed={activeId === bot.id}
                    disabled={disabled} onClick={() => select(bot.id)}>
                    <BotAvatar name={bot.name} emoji={bot.emoji} />
                    <span className="bot-summary">{bot.name}<span>{bot.instructions}</span></span>
                    {!!needsYou?.[bot.id] && <span className="bot-badge">需要你 {needsYou[bot.id]}</span>}
                    {activeId === bot.id && <CheckIcon size={15} />}
                  </button>
                  <button type="button" className="bot-row-settings" disabled={disabled} aria-label={`设置 ${bot.name}`}
                    onClick={() => { dialog.current?.close(); onSettings(bot.id); }}>设置</button>
                </div>
              ))}
              <button type="button" className="bot-create" onClick={createDraft}>
                <PlusIcon size={15} />新建 Bot
              </button>
            </div>
          ) : (
            <form className="bot-create-form" onSubmit={event => {
              event.preventDefault();
              if (disabled || !name || duplicate || !draft.instructions.trim()) return;
              void persist(async () => {
                await onSave({ ...draft, id: draft.id || "bot-" + crypto.randomUUID().slice(0, 8), name,
                  instructions: draft.instructions.trim(), memory: draft.memory.trim() });
                edit(null);
                dialog.current?.close();
              });
            }}>
              <div className="bot-create-body">
                {!draft.instructions && !draft.name && (
                  <div className="bot-templates grid">
                    <span>从模板创建</span>
                    {botTemplates.map(template => (
                      <button type="button" key={template.id} onClick={() => edit({ ...draft, ...botFromTemplate(template) })}>
                        <span>{template.emoji} {template.name}</span><small>{template.summary}</small>
                      </button>
                    ))}
                  </div>
                )}
                <BotIdentityFields draft={draft} setDraft={setDraft} duplicate={duplicate} creating />
                <BotSkillsField bot={draft} skillsMode={skillsMode} client={client} cwd={draft.projectPath} update={setDraft} />
                {error && <span role="alert">{error}</span>}
              </div>
              <div className="bot-actions">
                <button type="button" onClick={() => createOnly ? dialog.current?.close() : edit(null)}>{createOnly ? "取消" : "返回"}</button>
                <button type="submit" className="bot-primary" disabled={disabled || !name || duplicate || !draft.instructions.trim()}>保存并使用</button>
              </div>
            </form>
          )}
        </div>
      </dialog>
    </>
  );
}
