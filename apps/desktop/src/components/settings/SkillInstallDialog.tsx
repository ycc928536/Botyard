import { useEffect, useRef, useState } from "react";
import type { OfficialSkill, OfficialSkillFile, SkillInstallProgress, SkillPlace, SkillReview } from "@app/protocol";
import { officialSkillSummaries } from "../../data/officialSkills";
import type { AgentClient } from "../../services/agentClient";
import { marketRequest } from "../../services/skillMarket";
import { ExternalLink } from "../ExternalLink";
import { SkillDialog } from "./SkillDialog";

export type Occupied = { user?: "installed" | "conflict"; project?: "installed" | "conflict" };

export const occupiedText = { installed: "已安装", conflict: "同名冲突" } as const;
const REPOSITORY = "https://github.com/anthropics/skills";

export function skillSummary(skill: OfficialSkill) {
  return officialSkillSummaries[skill.id] ?? (skill.description || "没能读取说明");
}

function size(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const [value, unit] = bytes < 1024 * 1024 ? [bytes / 1024, "KB"] : [bytes / 1024 / 1024, "MB"];
  return `${Number(value.toFixed(1))} ${unit}`;
}

const reason = (error: unknown) => error instanceof Error ? error.message : String(error);

export function SkillInstallDialog(props: {
  client: AgentClient;
  skill: OfficialSkill;
  commit: string;
  cwd?: string;
  occupied: Occupied;
  onClose: () => void;
  onInstalled: (id: string) => void;
}) {
  const { client, onClose, onInstalled } = props;
  // What was on screen when the window opened is what gets installed.
  const [{ skill, commit, cwd, occupied }] = useState(() => props);
  const blocked = {
    user: occupied.user && occupiedText[occupied.user],
    project: !cwd ? "没有关联项目" : occupied.project && occupiedText[occupied.project]
  };
  const [scope, setScope] = useState<"user" | "project" | undefined>(
    () => !blocked.user ? "user" : !blocked.project ? "project" : undefined);
  const [review, setReview] = useState<{ data?: SkillReview; error?: string }>({});
  const [attempt, setAttempt] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<SkillInstallProgress>(null);
  const [error, setError] = useState("");
  const job = useRef<{ id: string; cancelled: boolean }>(undefined);
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);
  const alive = useRef(true);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; clearInterval(timer.current); };
  }, []);

  useEffect(() => {
    let stale = false;
    setReview({});
    marketRequest<SkillReview>(client, { operation: "review", id: skill.id, commit }).then(
      data => { if (!stale) setReview({ data }); },
      failure => { if (!stale) setReview({ error: reason(failure) }); }
    );
    return () => { stale = true; };
  }, [client, skill.id, commit, attempt]);

  async function install() {
    if (!scope) return;
    const current = { id: crypto.randomUUID(), cancelled: false };
    job.current = current;
    const place: SkillPlace = scope === "project" ? { scope, cwd: cwd! } : { scope };
    setInstalling(true);
    setProgress(null);
    setError("");
    cancelRef.current?.focus();
    timer.current = setInterval(() => {
      marketRequest<SkillInstallProgress>(client, { operation: "progress", jobId: current.id })
        .then(value => { if (alive.current && job.current === current && value) setProgress(value); }, () => undefined);
    }, 500);
    try {
      await marketRequest(client, { operation: "install", jobId: current.id, id: skill.id, commit, place });
      if (alive.current) onInstalled(skill.id);
    } catch (failure) {
      if (!alive.current) return;
      if (current.cancelled) return onClose();
      setError(reason(failure));
    } finally {
      clearInterval(timer.current);
      job.current = undefined;
      if (alive.current) setInstalling(false);
    }
  }

  function cancel() {
    const current = job.current;
    if (!current) return onClose();
    current.cancelled = true;
    // The install request itself reports how it ended.
    marketRequest(client, { operation: "cancel", jobId: current.id }).catch(() => undefined);
  }

  const scripts = skill.files.filter(file => file.script);
  const others = skill.files.filter(file => !file.script);
  const address = (path: string) => `${REPOSITORY}/blob/${commit}/skills/${skill.id}/${path.split("/").map(encodeURIComponent).join("/")}`;
  const file = ({ path, size: bytes }: OfficialSkillFile) => (
    <li key={path}>
      <ExternalLink href={address(path)}>{path}</ExternalLink>
      <span>{size(bytes)}</span>
      {path === "SKILL.md" ? (
        <button type="button" className="settings-mini-btn" disabled={!review.data} aria-expanded={expanded}
          onClick={() => setExpanded(value => !value)}>{expanded ? "收起内容" : "查看内容"}</button>
      ) : null}
      {path === "SKILL.md" && expanded && review.data ? <pre>{review.data.skillMd}</pre> : null}
    </li>
  );
  const license = review.data?.license;

  return (
    <SkillDialog title={`安装 ${skill.id}`} cancelRef={cancelRef} onCancel={cancel} footer={<>
      <button type="button" ref={cancelRef} onClick={cancel}>取消</button>
      <button type="button" className="primary" disabled={!review.data || !scope || installing} onClick={() => void install()}>安装</button>
    </>}>
      <p>{skillSummary(skill)}</p>
      <dl>
        <dt>来源</dt>
        <dd><span>anthropics/skills · {commit.slice(0, 7)}</span> <ExternalLink href={`${REPOSITORY}/tree/${commit}/skills/${skill.id}`}>在 GitHub 查看</ExternalLink></dd>
        <dt>许可</dt>
        <dd>{license === "other" ? "见许可文件" : license === "none" ? "未附许可" : license ?? (review.error ? "没能读取" : "读取中…")}</dd>
        <dt>位置</dt>
        <dd>
          {(["user", "project"] as const).map(value => (
            <label key={value}>
              <input type="radio" name="skill-scope" checked={scope === value} disabled={!!blocked[value] || installing}
                onChange={() => setScope(value)} />
              {value === "user" ? "个人" : "当前项目"}{blocked[value] ? `（${blocked[value]}）` : ""}
            </label>
          ))}
          {scope ? <code>{scope === "user" ? "~" : cwd}/.claude/skills/{skill.id}</code> : <em>没有可以安装的位置</em>}
          {scope === "user" ? <small>Claude Code 也会使用装在这里的技能</small> : null}
        </dd>
      </dl>

      <strong>文件 · {skill.files.length} 个，{size(skill.files.reduce((sum, item) => sum + item.size, 0))}</strong>
      <div className="skill-files">
        {scripts.length ? <><h4>⚠ 脚本 {scripts.length} 个</h4><ul>{scripts.map(file)}</ul></> : <h4>不含脚本</h4>}
        {others.length ? <><h4>其他 {others.length} 个</h4><ul>{others.map(file)}</ul></> : null}
      </div>
      {scripts.length ? <p className="skill-warning">技能可能让机器人运行这些脚本，脚本会以你的权限执行。</p> : null}

      {!review.data && !review.error ? <p role="status">正在读取许可和 SKILL.md…</p> : null}
      {review.error ? <div role="alert" className="skill-warning"><span>{review.error}</span>
        <button type="button" className="settings-mini-btn" onClick={() => setAttempt(value => value + 1)}>重试</button></div> : null}
      {installing ? <p role="status">{progress?.total ? `正在下载 ${progress.done} / ${progress.total}` : "正在准备下载…"}</p> : null}
      {error ? <div role="alert" className="skill-warning">安装失败：{error}</div> : null}
    </SkillDialog>
  );
}
