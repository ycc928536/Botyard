import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { SkillMarket } from "./SkillMarket";
import { SkillRemoveDialog } from "./SkillRemoveDialog";
import type { ListSkillsPayload, SkillInfo, SkillPlace, SkillSource } from "@app/protocol";
import type { AgentClient } from "../../services/agentClient";
import { listSkills } from "../../services/extensions";
import type { RunSettings } from "../../types/app";
import type { Bot } from "../../utils/bots";
import { isTauriRuntime } from "../../utils/botStore";
import { toolSet } from "../../utils/sdkOptions";
import "./runSettings.css";
import { bundledSkills, bundledSkill } from "../../data/bundledSkills";
import { BOTYARD_PREFIX, INLINE_SKILL_LIMIT } from "../../utils/bundledSkills";
import "./skillMarket.css";

const MODES: { value: RunSettings["skillsMode"]; label: string; note: string }[] = [
  { value: "default", label: "跟随默认", note: "不传 skills 配置，沿用 CLI 默认行为。" },
  { value: "all", label: "全部", note: "运行时加载全部已发现的技能。" },
  { value: "list", label: "指定列表", note: "Claude 内置技能也会隐藏，除非手动加入" },
  { value: "off", label: "关闭", note: "本次运行不向模型提供任何技能。" }
];
const GROUPS: { source: SkillSource; label: string }[] = [
  { source: "user", label: "个人" },
  { source: "project", label: "项目" },
  { source: "bot", label: "Bot" }
];

type Scan = { skills?: SkillInfo[]; error?: string };

const slashed = (path: string) => path.replaceAll("\\", "/");
/** The folder name, which is what the market installs and removes by. */
const folderName = (skill: SkillInfo) => slashed(skill.path).split("/").at(-2)!;

/** Where a market skill can be removed from: the user folder or this project, never a parent's. */
function removalPlace(skill: SkillInfo, cwd?: string): SkillPlace | undefined {
  if (!skill.repository) return undefined;
  if (skill.source === "user") return { scope: "user" };
  const own = cwd && `${slashed(cwd).replace(/\/$/, "")}/.claude/skills/${folderName(skill)}/SKILL.md`;
  return skill.source === "project" && slashed(skill.path) === own ? { scope: "project", cwd: cwd! } : undefined;
}

function problemText(skill: SkillInfo) {
  if (skill.problem === "unreadable") return "读取失败";
  if (skill.problem !== "missing_description") return "";
  return skill.source === "bot" ? "缺少说明，模型看不到" : "缺少说明，使用自定义密钥或地址时模型看不到";
}

/** Whether the chosen built-in tool set leaves out the tool that loads skills. */
function lacksSkillTool(tools: string) {
  try {
    const parsed = toolSet(tools);
    return Array.isArray(parsed) && !parsed.includes("Skill");
  } catch {
    return false; // Invalid JSON is reported by the tools page.
  }
}

export function SkillsSettings({ bots, client, cwd, settings, disabled = false, onUpdate }: {
  bots: Bot[];
  client: AgentClient;
  cwd?: string;
  settings: RunSettings;
  disabled?: boolean;
  onUpdate: (key: "skills" | "skillsMode", value: string) => void;
}) {
  const desktop = isTauriRuntime();
  const request = JSON.stringify({
    cwd,
    bots: bots.filter(bot => bot.home).map(({ id, name, home }) => ({ id, name, home }))
  } as ListSkillsPayload);
  const [market, setMarket] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; installed?: string }>();
  const [removal, setRemoval] = useState<{ skill: SkillInfo; place: SkillPlace }>();
  const [scan, setScan] = useState<Scan>({});
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [name, setName] = useState("");
  const [revealError, setRevealError] = useState("");

  useEffect(() => {
    if (!desktop) return;
    let stale = false;
    setScan({});
    listSkills(client, JSON.parse(request) as ListSkillsPayload).then(
      skills => { if (!stale) setScan({ skills }); },
      reason => { if (!stale) setScan({ error: reason instanceof Error ? reason.message : String(reason) }); }
    );
    return () => { stale = true; };
  }, [client, desktop, request, attempt]);

  const mode = MODES.find(item => item.value === settings.skillsMode) ?? MODES[0]!;
  const listMode = mode.value === "list";
  const chosen = [...new Set(settings.skills.split(/\r?\n/).map(line => line.trim()).filter(Boolean))];
  const found = scan.skills ?? [];
  const needle = query.trim().toLowerCase();
  const matches = (...text: string[]) => !needle || text.some(part => part.toLowerCase().includes(needle));
  // Before a scan succeeds nothing is known to be missing, so the names are only listed.
  const shipped = (item: string) => item.startsWith(BOTYARD_PREFIX) && !!bundledSkill(item.slice(BOTYARD_PREFIX.length));
  const unshipped = chosen.filter(item => !shipped(item));
  const extra = scan.skills ? unshipped.filter(item => !found.some(skill => skill.name === item)) : unshipped;
  const bundledShown = bundledSkills.filter(skill => matches(skill.id, skill.title, skill.summary));
  const extraTitle = `${scan.skills ? "未找到" : "已加入列表"} · ${extra.length}`;
  const shownExtra = extra.filter(item => matches(item));

  const write = (names: string[]) => onUpdate("skills", names.join("\n"));
  const toggle = (skill: string) => write(chosen.includes(skill) ? chosen.filter(item => item !== skill) : [...chosen, skill]);
  const add = () => {
    const value = name.trim();
    if (value && !chosen.includes(value)) write([...chosen, value]);
    setName("");
  };
  const installed = (id: string) => {
    setFeedback({ text: `已安装 ${id}`, installed: id });
    setAttempt(value => value + 1);
  };
  const removed = (id: string, backup?: string) => {
    const { skill } = removal!;
    // Another skill of the same name keeps it enabled.
    if (!found.some(other => other.path !== skill.path && other.name === skill.name) && chosen.includes(skill.name)) {
      write(chosen.filter(item => item !== skill.name));
    }
    setRemoval(undefined);
    setFeedback({ text: `已卸载 ${id}${backup ? `，改动过的内容在 ${backup}` : ""}` });
    setAttempt(value => value + 1);
  };
  const added = feedback?.installed;

  const reveal = (path: string) => {
    setRevealError("");
    invoke("reveal_skill", { path }).catch(reason => setRevealError(String(reason)));
  };

  return (
    <section className="settings-card skill-card">
      <div className="settings-segmented" role="group" aria-label="技能管理">
        <button type="button" className={!market ? "active" : ""} aria-pressed={!market} onClick={() => setMarket(false)}>已安装</button>
        <button type="button" className={market ? "active" : ""} aria-pressed={market} onClick={() => setMarket(true)}>技能市场</button>
      </div>
      {feedback && <div className="skill-feedback" role="status">
        <span>{feedback.text}{added && mode.value === "off" ? "。Skills 目前已关闭，这个技能还不会被使用" : ""}</span>
        {added && listMode && !chosen.includes(added) ? <button type="button" className="settings-mini-btn" disabled={disabled}
          aria-label={`加入列表 ${added}`} onClick={() => write([...chosen, added])}>加入列表</button> : null}
      </div>}
      {removal ? <SkillRemoveDialog client={client} id={folderName(removal.skill)} place={removal.place}
        onClose={() => setRemoval(undefined)} onRemoved={removed} /> : null}
      {market ? <SkillMarket client={client} cwd={cwd} installed={found} disabled={disabled} onInstalled={installed} /> : <>
      <div className="settings-card-head">
        <div>
          <h3>Skills 能力管理</h3>
          <p>列出本机的个人、项目和 Bot 技能，选择运行时启用哪些</p>
        </div>
        <div className="settings-card-actions">
          <div className="settings-segmented" role="group" aria-label="Skills 模式">
            {MODES.map(item => (
              <button key={item.value} className={item === mode ? "active" : ""} type="button" disabled={disabled}
                aria-pressed={item === mode} onClick={() => onUpdate("skillsMode", item.value)}>{item.label}</button>
            ))}
          </div>
        </div>
      </div>

      {lacksSkillTool(settings.tools) ? <div className="skill-warning">当前的内置工具集不含 Skill，技能不会被使用</div> : null}
      <div className="settings-note-box">{mode.note}</div>
      {mode.value === "off" ? null : <div className="settings-note-box">{listMode
        ? `没有关联项目的对话只能使用方法类，最多 ${INLINE_SKILL_LIMIT} 个`
        : "普通对话关联项目后可以使用全部；机器人只使用自己勾选的"}</div>}

      {listMode ? (
        <div className="settings-field"><div className="settings-path-row">
          <input aria-label="技能名称" placeholder="手动加入名称，例如 browser:control" disabled={disabled} value={name}
            onChange={event => setName(event.target.value)}
            onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); add(); } }} />
          <button type="button" className="settings-mini-btn" disabled={disabled || !name.trim()} onClick={add}>加入列表</button>
        </div></div>
      ) : null}

      {desktop ? (
        <div className="settings-field"><div className="settings-path-row">
          <input aria-label="搜索技能" placeholder="搜索名称或说明…" value={query} onChange={event => setQuery(event.target.value)} />
          <button type="button" className="settings-mini-btn" onClick={() => setAttempt(value => value + 1)}>重新扫描</button>
        </div></div>
      ) : <div className="settings-note-box">需要在桌面端查看本机技能</div>}

      {scan.error ? (
        <div className="skill-warning" role="alert">
          <span>扫描失败：{scan.error}</span>
          <button type="button" className="settings-mini-btn" onClick={() => setAttempt(value => value + 1)}>重试</button>
        </div>
      ) : null}
      {revealError ? <div className="skill-warning" role="alert">{revealError}</div> : null}
      {desktop && !scan.skills && !scan.error ? <p className="skill-empty">正在扫描本机技能…</p> : null}

      {bundledShown.length ? (
        <div className="skill-group" role="group" aria-label={`Botyard 自带 · ${bundledSkills.length}`}>
          <h4>Botyard 自带 · {bundledSkills.length}</h4>
          {bundledShown.map(skill => {
            const name = BOTYARD_PREFIX + skill.id;
            return (
              <div className="skill-row" key={skill.id}>
                <input type="checkbox" aria-label={`启用 ${skill.title}`} checked={chosen.includes(name)}
                  disabled={disabled || !listMode} onChange={() => toggle(name)} />
                <strong>{skill.title}</strong>
                <span className="skill-detail">
                  <span>{skill.summary}</span>
                  <span>来源 {skill.source} · 许可 {skill.license}</span>
                </span>
              </div>
            );
          })}
        </div>
      ) : null}

      {GROUPS.map(({ source, label }) => {
        const all = found.filter(skill => skill.source === source);
        const shown = all.filter(skill => matches(skill.name, skill.description));
        if (!shown.length) return null;
        const title = `${label} · ${all.length}${source === "bot" ? "（随 Bot 自动启用）" : ""}`;
        return (
          <div className="skill-group" role="group" aria-label={title} key={source}>
            <h4>{title}</h4>
            {shown.map(skill => (
              <div className="skill-row" key={skill.path}>
                {source === "bot" ? <span /> : (
                  <input type="checkbox" aria-label={`启用 ${skill.name}`} checked={chosen.includes(skill.name)}
                    disabled={disabled || !listMode} onChange={() => toggle(skill.name)} />
                )}
                <strong>{skill.name}</strong>
                <span className="skill-detail">
                  {skill.repository ? <span>{skill.repository} · {skill.commit?.slice(0, 7)}</span> : null}
                  {skill.botName ? <span className="profile-badge">{skill.botName}</span> : null}
                  {skill.description ? <span title={skill.description}>{skill.description}</span> : null}
                  {problemText(skill) ? <em>{problemText(skill)}</em> : null}
                  {found.filter(other => other.name === skill.name).length > 1 ? <em>与另一个同名技能一起启用</em> : null}
                </span>
                <div className="skill-operations">
                {removalPlace(skill, cwd) ? (
                  <button type="button" className="settings-mini-btn" disabled={disabled} aria-label={`卸载 ${folderName(skill)}`}
                    onClick={() => setRemoval({ skill, place: removalPlace(skill, cwd)! })}>卸载</button>
                ) : null}
                <button type="button" className="settings-mini-btn" aria-label={`显示 ${skill.name}`} onClick={() => reveal(skill.path)}>显示</button>
                </div>
              </div>
            ))}
          </div>
        );
      })}

      {shownExtra.length ? (
        <div className="skill-group" role="group" aria-label={extraTitle}>
          <h4>{extraTitle}</h4>
          {shownExtra.map(item => (
            <div className="skill-row" key={item}>
              <span />
              <strong>{item}</strong>
              <span className="skill-detail">{scan.skills ? <em>本机没有这个技能</em> : null}</span>
              <button type="button" className="settings-mini-btn" disabled={disabled} aria-label={`移除 ${item}`}
                onClick={() => write(chosen.filter(other => other !== item))}>移除</button>
            </div>
          ))}
        </div>
      ) : null}

      {scan.skills && !found.length && !extra.length ? <p className="skill-empty">本机没有找到技能。</p> : null}
      {needle && found.length && !bundledShown.length && !shownExtra.length && !found.some(skill => matches(skill.name, skill.description))
        ? <p className="skill-empty">没有匹配的技能。</p> : null}
      </>}
    </section>
  );
}
