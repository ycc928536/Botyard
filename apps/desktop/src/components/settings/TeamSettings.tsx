import { useState } from "react";
import type { Bot } from "../../utils/bots";
import type { Team } from "../../utils/team";
import { initialTeam, saveTeamDefaults } from "../../utils/teamDefaults";
import "./teamSettings.css";

const modes = [
  ["confirm", "确认后分工", "先审阅协调员的计划，再决定是否执行。"],
  ["auto", "自动分工", "协调员直接派发任务，并汇总执行结果。"],
  ["free", "自由讨论", "用 @ 指定发言人，或让全员依次回复。"]
] as const;

export function TeamSettings({ bots, onDirtyChange }: { bots: Bot[]; onDirtyChange?: (dirty: boolean) => void }) {
  const [draft, setDraft] = useState(() => initialTeam(bots));
  const [status, setStatus] = useState<"saved" | "error" | "idle">("idle");
  const members = new Set(draft.memberIds);
  const valid = members.size >= 2 && members.has(draft.coordinatorId)
    && draft.memberIds.every(id => bots.some(bot => bot.id === id));

  function patch(changes: Partial<Team>) {
    setStatus("idle");
    onDirtyChange?.(true);
    setDraft({ ...draft, ...changes });
  }

  return (
    <div className="settings-stack team-defaults">
      <section className="settings-card">
        <h3>默认协作模式</h3>
        <p>仅用于新建群聊。已有群聊保留各自的设置和共享记忆。</p>
        <div className="default-modes">
          {modes.map(([mode, title, description]) => (
            <button type="button" key={mode} aria-pressed={mode === draft.mode}
              onClick={() => patch({ mode })}>
              <b>{title}</b><span>{description}</span>
            </button>
          ))}
        </div>
        {draft.mode !== "free" && <label className="team-check">
          <input type="checkbox" checked={draft.allowTemporary}
            onChange={event => patch({ allowTemporary: event.target.checked })} />
          允许协调员按需创建临时成员
        </label>}
      </section>
      <section className="settings-card">
        <h3>默认成员</h3>
        <label>协调员
          <select value={draft.coordinatorId} onChange={event => {
            const coordinatorId = event.target.value;
            patch({ coordinatorId, memberIds: [...members.add(coordinatorId)] });
          }}>
            {bots.map(bot => <option value={bot.id} key={bot.id}>{bot.name}</option>)}
          </select>
        </label>
        <div className="default-roster">
          {bots.map(bot => <label key={bot.id} className="team-check">
            <input type="checkbox" checked={members.has(bot.id)} disabled={draft.coordinatorId === bot.id}
              onChange={event => {
                if (event.target.checked) members.add(bot.id);
                else members.delete(bot.id);
                patch({ memberIds: [...members] });
              }} />
            {bot.name}
          </label>)}
        </div>
        {!valid && <p role="alert">请选择可用的协调员和至少一位其他成员。</p>}
        <label>默认协作目标
          <textarea rows={3} value={draft.goal} placeholder="例如，定位问题、提出修复方案并验证结果"
            onChange={event => patch({ goal: event.target.value })} />
        </label>
        <div className="team-save">
          {status === "saved" && <span role="status">已保存到本机</span>}
          {status === "error" && <span role="alert">保存失败，请检查本机存储空间。</span>}
          <button type="button" disabled={!valid} onClick={() => {
            try {
              saveTeamDefaults(draft);
              setStatus("saved");
              onDirtyChange?.(false);
            } catch {
              setStatus("error");
            }
          }}>保存群聊默认设置</button>
        </div>
      </section>
    </div>
  );
}
