import { useEffect, useState } from "react";
import type { Bot } from "../utils/bots";
import type { Team } from "../utils/team";
import { BotAvatar } from "./BotAvatar";
import { AvatarStack } from "./GroupAvatar";
import { ChevronDownIcon } from "./Icons";
import "./teamPanel.css";

export type TeamProgress = {
  phase: "planning" | "waiting" | "working" | "summary" | "done" | "stopped";
  steps: {
    name: string; task: string; failed?: boolean; temporary?: Bot;
    startedAt?:number; finishedAt?:number; result?:string; files?:string[];
    from?:string; review?:string;
  }[];
  /** Number of finished steps. */
  index: number;
  /** Steps running right now; several at once when the plan has independent tasks. */
  running?: number[];
  /** Steps that have finished. */
  done?: number[];
};

export type TeamPanelProps = {
  team: Team;
  bots: Bot[];
  progress?: TeamProgress;
  onMention: (name: string) => void;
  onKeep: (bot: Bot) => void;
  busy: boolean;
};

const modes = { auto: "自动分工", confirm: "确认后执行", free: "自由协作" };
const phases = {
  planning: "正在规划", waiting: "待确认分工", working: "执行中",
  summary: "正在汇总", done: "已完成", stopped: "已停止"
};

export function TeamPanel({ team, bots, progress, onMention, onKeep, busy }: TeamPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const phase = progress?.phase;
  const members = [...new Set([team.coordinatorId, ...team.memberIds])].map(id => bots.find(bot => bot.id === id)).filter((bot): bot is Bot => !!bot);
  const temporary = new Map<string, Bot>();
  for (const step of progress?.steps ?? []) {
    if (step.temporary) temporary.set(step.temporary.name, step.temporary);
  }

  useEffect(() => {
    if (phase === "waiting" || phase === "done") setExpanded(true);
  }, [phase]);

  return (
    <section className="team-panel" aria-label="团队协作">
      <button className="team-disclosure" type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <ChevronDownIcon size={14} />
        <AvatarStack members={members} />
        <strong>{members.length} 位成员</strong>
        <span>{modes[team.mode]}</span>
      </button>
      {progress && phase !== "stopped" && phase !== "done" && <span role="status">
          {phases[progress.phase]}
          {phase === "working" && ` ${Math.min(progress.index + (progress.running?.length || 1), progress.steps.length)}/${progress.steps.length}`}
      </span>}
      {expanded && <>
        <div className="team-roles">
          {members.map(bot => {
            const label = (bot.id === team.coordinatorId ? "协调 · " : "") + bot.name;
            return team.mode === "free" ? (
              <button key={bot.id} type="button" disabled={busy} title={`在输入框中提及 ${bot.name}`}
                onClick={() => onMention(bot.name)}><BotAvatar name={bot.name} emoji={bot.emoji} className="team-avatar" />{bot.id === team.coordinatorId && "协调 · "}@{bot.name}</button>
            ) : <span key={bot.id} title={bot.instructions}><BotAvatar name={bot.name} emoji={bot.emoji} className="team-avatar" />{label}</span>;
          })}
          {team.mode !== "free" && team.allowTemporary && <small>允许临时成员</small>}
        </div>
        {phase === "done" && temporary.size > 0 && (
          <div className="team-roles">
            {Array.from(temporary.values()).map(bot =>
              bots.some(item => item.id === bot.id || item.name === bot.name)
                ? <span key={bot.name}>{bot.name} 已在助手列表</span>
                : <button key={bot.name} type="button" disabled={busy} onClick={() => onKeep(bot)}>保留 {bot.name}</button>
            )}
          </div>
        )}
      </>}
    </section>
  );
}

/** The plan and its live progress; shown next to the composer rather than pinned above the conversation. */
export function TeamSteps({ progress, busy, onConfirm, onReject }:
  { progress?: TeamProgress; busy: boolean; onConfirm: () => void; onReject: () => void }) {
  const phase = progress?.phase;
  const [manual, setManual] = useState<boolean>();
  useEffect(() => setManual(undefined), [phase]);
  if (!progress || !progress.steps.length) return null;
  // The plan stays out of the way while members work, but opens when it needs a decision.
  const open = manual ?? (phase === "waiting");
  const active = phase === "working" ? progress.steps.filter((_, i) =>
    progress.running ? progress.running.includes(i) : i === progress.index
  ).map(step => step.name) : [];
  const failed = progress.steps.filter(step=>step.failed).length;
  const completed = phase === "done" || phase === "summary" ? progress.steps.length-failed : progress.done?.length ?? progress.index;
  return (
    <section className="team-plan" data-phase={phase} aria-label="团队分工">
      <button type="button" className="team-plan-toggle" aria-expanded={open} onClick={() => setManual(!open)}>
        <ChevronDownIcon size={13} />
        <strong>{phase === "stopped" || phase === "done" ? "分工记录" : `分工 · ${phases[progress.phase]}`}</strong>
        {active.length > 0 && <small>{active.join("、")}</small>}
        <span>{phase === "waiting" ? `${progress.steps.length} 项任务` : `${completed}/${progress.steps.length} 完成`}</span>
      </button>
      {open && <>
          <ol className="team-steps">
            {progress.steps.map((step, i) => {
              const current = phase === "working" && (progress.running ? progress.running.includes(i) : i === progress.index);
              const complete = phase === "done" || phase === "summary" ||
                (progress.done ? progress.done.includes(i) : (phase === "working" || phase === "stopped") && i < progress.index);
              return (
                <li key={i} data-complete={complete && !step.failed} data-failed={step.failed} aria-current={current ? "step" : undefined}>
                  <span>{step.failed ? "×" : complete ? "✓" : i + 1}</span>
                  <div title={step.task}><b>{step.name}{step.temporary && "（临时）"}</b><span className="team-step-task">{step.failed && "失败 · "}{step.task}</span>{step.temporary && <details><summary>查看临时角色指令</summary>{step.temporary.instructions}</details>}</div>
                </li>
              );
            })}
          </ol>
        {phase === "waiting" && (
          <div className="team-decisions">
            <button type="button" disabled={busy} onClick={onReject}>拒绝计划</button>
            <button type="button" disabled={busy || !progress?.steps.length} onClick={onConfirm}>确认并执行</button>
          </div>
        )}
      </>}
    </section>
  );
}
