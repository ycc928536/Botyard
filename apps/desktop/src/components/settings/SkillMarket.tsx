import { useCallback, useEffect, useState } from "react";
import type { SkillCatalog, SkillInfo } from "@app/protocol";
import type { AgentClient } from "../../services/agentClient";
import { loadCatalog } from "../../services/skillMarket";
import { isTauriRuntime } from "../../utils/botStore";
import { bundledSkill } from "../../data/bundledSkills";
import { occupiedText, SkillInstallDialog, skillSummary, type Occupied } from "./SkillInstallDialog";
import "./skillMarket.css";

/** What already sits where `id` would be installed. Decided by folder name, as the install is. */
function occupiedPlaces(installed: SkillInfo[], id: string, cwd?: string): Occupied {
  const projectFile = cwd && `${cwd.replaceAll("\\", "/").replace(/\/$/, "")}/.claude/skills/${id}/SKILL.md`;
  const state = (skill?: SkillInfo) => skill && (skill.repository ? "installed" as const : "conflict" as const);
  return {
    user: state(installed.find(skill => skill.source === "user" && skill.path.replaceAll("\\", "/").split("/").at(-2) === id)),
    project: state(installed.find(skill => skill.source === "project" && skill.path.replaceAll("\\", "/") === projectFile))
  };
}

export function SkillMarket({ client, cwd, installed, disabled = false, onInstalled }: {
  client: AgentClient;
  cwd?: string;
  installed: SkillInfo[];
  disabled?: boolean;
  onInstalled: (id: string) => void;
}) {
  const desktop = isTauriRuntime();
  const [state, setState] = useState<{ catalog?: SkillCatalog; loading?: boolean; error?: string }>({});
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<{ id: string; commit: string; cwd?: string }>();

  const load = useCallback((refresh: boolean) => {
    if (!desktop) return;
    setState(current => ({ catalog: current.catalog, loading: true }));
    loadCatalog(client, { refresh }).then(
      catalog => setState({ catalog }),
      error => setState(current => ({ catalog: current.catalog, error: error instanceof Error ? error.message : String(error) }))
    );
  }, [client, desktop]);
  useEffect(() => load(false), [load]);

  if (!desktop) return <div className="settings-note-box">需要在桌面端使用技能市场</div>;

  const { catalog } = state;
  const needle = query.trim().toLowerCase();
  const shown = catalog?.skills.filter(skill =>
    [skill.id, skillSummary(skill), skill.description].some(text => text.toLowerCase().includes(needle))) ?? [];
  const selected = chosen && catalog?.skills.find(skill => skill.id === chosen.id);

  return (
    <div className="skill-market">
      <div className="settings-field"><div className="settings-path-row">
        <input type="search" aria-label="搜索市场技能" placeholder="搜索名称或说明…" value={query} onChange={event => setQuery(event.target.value)} />
        <button type="button" className="settings-mini-btn" disabled={state.loading} onClick={() => load(true)}>刷新</button>
      </div></div>
      {catalog ? <small>官方仓库 anthropics/skills · {catalog.skills.length} 个</small> : null}
      {state.loading ? <p role="status">正在从 GitHub 读取官方目录，可能需要十几秒…</p> : null}
      {state.error ? <div role="alert" className="skill-warning"><span>{state.error}</span>
        <button type="button" className="settings-mini-btn" onClick={() => load(false)}>重试</button></div> : null}
      {catalog && !shown.length ? <p>没有匹配的技能</p> : null}
      {shown.map(skill => {
        const occupied = occupiedPlaces(installed, skill.id, cwd);
        const shipped = !!bundledSkill(skill.id);
        const free = !shipped && (!occupied.user || (!!cwd && !occupied.project));
        return (
          <article key={skill.id} aria-label={skill.id}>
            <strong>{skill.id}</strong>
            <span>{skillSummary(skill)}</span>
            <div>
              {occupied.user ? <small>{occupiedText[occupied.user]} · 个人</small> : null}
              {occupied.project ? <small>{occupiedText[occupied.project]} · 当前项目</small> : null}
              {shipped ? <small>Botyard 已自带</small> : null}
              {free ? <button type="button" className="settings-mini-btn" aria-label={`安装 ${skill.id}`} disabled={disabled}
                onClick={() => setChosen({ id: skill.id, commit: catalog!.commit, cwd })}>安装</button> : null}
            </div>
          </article>
        );
      })}
      {chosen && selected ? (
        <SkillInstallDialog key={chosen.id} client={client} skill={selected} commit={chosen.commit} cwd={chosen.cwd}
          occupied={occupiedPlaces(installed, chosen.id, chosen.cwd)} onClose={() => setChosen(undefined)}
          onInstalled={id => { setChosen(undefined); onInstalled(id); }} />
      ) : null}
    </div>
  );
}
