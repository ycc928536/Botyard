import { useEffect, useId, useState } from "react";

import { bundledSkills } from "../data/bundledSkills";
import type { AgentClient } from "../services/agentClient";
import { listSkills } from "../services/extensions";
import type { SkillsMode } from "../types/app";
import type { Bot } from "../utils/bots";
import { isTauriRuntime } from "../utils/botStore";
import { INLINE_SKILL_LIMIT } from "../utils/bundledSkills";
import "./botSkills.css";

type Own = { name: string; description: string };

/** The skills already in the bot's own folder, or the ones a new bot will be created with. */
function useOwnSkills(bot: Bot, client: AgentClient, desktop: boolean) {
  const { id, name, home } = bot;
  const [found, setFound] = useState<Own[]>([]);
  useEffect(() => {
    if (!desktop || !home) return;
    let stale = false;
    listSkills(client, { bots: [{ id, name, home }] }).then(
      skills => { if (!stale) setFound(skills.filter(skill => skill.source === "bot")); },
      () => {},
    );
    return () => { stale = true; };
  }, [client, desktop, id, name, home]);
  return home ? found : (bot.skills ?? []).map(skill => ({ name: skill.name, description: "" }));
}

export function BotSkillsField({ bot, skillsMode, client, cwd, update }: {
  bot: Bot;
  skillsMode: SkillsMode;
  client: AgentClient;
  cwd?: string;
  update: (bot: Bot) => void;
}) {
  const ids = useId();
  const own = useOwnSkills(bot, client, isTauriRuntime());
  const chosen = bot.bundledSkills ?? [];
  const codex = bot.policy?.runtime === "codex";
  /** Chat-only and read-only bots have no Skill tool: only methods, written into the prompt. */
  const restricted = !!bot.noTools || bot.policy?.access === "plan";
  const methods = chosen.filter(id => bundledSkills.some(skill => skill.id === id && skill.kind === "method"));
  const unknown = chosen.filter(id => !bundledSkills.some(skill => skill.id === id));
  const write = (next: string[]) => update({ ...bot, bundledSkills: next });

  function note(id: string, kind: "method" | "tool") {
    if (codex) return "";
    const checked = chosen.includes(id);
    if (kind === "tool") {
      if (restricted) return checked ? "当前不生效" : "需要允许使用工具";
      return cwd ? "" : "关联项目后生效";
    }
    if (!restricted) return "";
    if (checked) return methods.indexOf(id) >= INLINE_SKILL_LIMIT ? "当前不生效" : "";
    return methods.length >= INLINE_SKILL_LIMIT ? `最多 ${INLINE_SKILL_LIMIT} 个` : "";
  }

  return (
    <section className="bot-skills">
      <div className="bot-skills-head">
        <strong>Skills · 已选 {chosen.length}</strong>
      </div>
      {codex && <p>Codex 不使用这里的 Skills</p>}
      {skillsMode === "off" && <p className="bot-skills-warning">Skills 已在设置中关闭</p>}
      {(["method", "tool"] as const).map(kind => (
        <div className="bot-skills-group" role="group" aria-label={kind === "method" ? "方法" : "工具"} key={kind}>
          <h4>{kind === "method" ? "方法" : "工具"}</h4>
          {bundledSkills.filter(skill => skill.kind === kind).map(skill => {
            const checked = chosen.includes(skill.id);
            const full = kind === "method" && restricted && methods.length >= INLINE_SKILL_LIMIT;
            const blocked = codex || (!checked && (full || (kind === "tool" && restricted)));
            const description = `${ids}-${skill.id}`;
            return (
              <div className="bot-skill-row" key={skill.id}>
                <label>
                  <input type="checkbox" aria-label={skill.title} aria-describedby={description} checked={checked} disabled={blocked}
                    onChange={() => write(checked ? chosen.filter(item => item !== skill.id) : [...chosen, skill.id])} />
                  <span aria-hidden="true">{skill.title}</span>
                </label>
                <span className="bot-skill-detail" id={description}>
                  <span>{skill.summary}</span>
                  {note(skill.id, kind) && <em>{note(skill.id, kind)}</em>}
                </span>
              </div>
            );
          })}
        </div>
      ))}
      {own.length > 0 && (
        <div className="bot-skills-group" role="group" aria-label="机器人自己的（自动启用）">
          <h4>机器人自己的（自动启用）</h4>
          {own.map(skill => (
            <div className="bot-skill-row" key={skill.name}>
              <label><span>{skill.name}</span></label>
              <span className="bot-skill-detail"><span>{skill.description}</span></span>
            </div>
          ))}
        </div>
      )}
      {unknown.map(id => (
        <div className="bot-skill-row" key={id}>
          <label><span>{id}</span></label>
          <span className="bot-skill-detail"><em>此版本没有这个技能</em></span>
          <button type="button" aria-label={`移除 ${id}`} onClick={() => write(chosen.filter(item => item !== id))}>移除</button>
        </div>
      ))}
    </section>
  );
}
