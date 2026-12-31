import { useState } from "react";
import type { ChangedFile, RunStatus } from "../types/app";
import type { PanelTab } from "../utils/panelTabs";
import { PANEL_LABELS } from "../utils/panelTabs";
import { labels, type BackgroundTaskItem, type Phase, type SubagentItem } from "../utils/activity";
import {
  ActivityIcon,
  BookIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleXIcon,
  FileDiffIcon,
  FileIcon,
  InboxIcon,
  PlugIcon,
  SlidersIcon,
  TerminalIcon,
  UsersIcon
} from "./Icons";

export type OverviewDetail =
  | { kind: "subagent"; item: SubagentItem }
  | { kind: "task"; item: BackgroundTaskItem };

type RightPanelOverviewProps = {
  tabs: PanelTab[];
  changedFiles: ChangedFile[];
  badges?: Partial<Record<PanelTab, number>>;
  mcpActiveCount?: number;
  runStatus: RunStatus;
  subagents: SubagentItem[];
  backgroundTasks: BackgroundTaskItem[];
  onSelectTab: (tab: PanelTab) => void;
  onSelectSubagent: (item: SubagentItem) => void;
  onSelectTask: (item: BackgroundTaskItem) => void;
};

function navIcon(tab: PanelTab) {
  switch (tab) {
    case "changes": return <FileDiffIcon size={16} aria-hidden="true" />;
    case "files": return <FileIcon size={16} aria-hidden="true" />;
    case "terminal": return <TerminalIcon size={16} aria-hidden="true" />;
    case "plugins": return <PlugIcon size={16} aria-hidden="true" />;
    case "todo": return <InboxIcon size={16} aria-hidden="true" />;
    case "memory": return <BookIcon size={16} aria-hidden="true" />;
    case "botSettings": return <SlidersIcon size={16} aria-hidden="true" />;
    case "team": return <UsersIcon size={16} aria-hidden="true" />;
    case "run": return <ActivityIcon size={16} aria-hidden="true" />;
    default: return null;
  }
}

function PhaseIcon({ phase, variant }: { phase: Phase; variant: "subagent" | "task" }) {
  if (phase === "running") {
    return <span className="overview-phase-spinner" aria-label="执行中" />;
  }
  if (phase === "error" || phase === "stopped") {
    return <CircleXIcon size={15} className={`overview-phase-icon is-${phase}`} aria-hidden="true" />;
  }
  if (variant === "task") {
    return <TerminalIcon size={15} className={`overview-phase-icon is-${phase}`} aria-hidden="true" />;
  }
  if (phase === "done") {
    return <CircleCheckIcon size={15} className="overview-phase-icon is-done" aria-hidden="true" />;
  }
  return <span className="overview-phase-pending" aria-hidden="true" />;
}

function formatDuration(startedAt?: number, endedAt?: number): string | undefined {
  if (!startedAt) return undefined;
  const end = endedAt ?? Date.now();
  const seconds = Math.max(0, Math.round((end - startedAt) / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function RightPanelOverview({
  tabs,
  changedFiles,
  badges,
  mcpActiveCount = 0,
  runStatus,
  subagents,
  backgroundTasks,
  onSelectTab,
  onSelectSubagent,
  onSelectTask
}: RightPanelOverviewProps) {
  const [subagentsOpen, setSubagentsOpen] = useState(false);
  const [tasksOpen, setTasksOpen] = useState(false);

  const navTabs = tabs.filter(tab => tab !== "overview");
  let totalPlus = 0;
  let totalMinus = 0;
  for (const file of changedFiles) {
    totalPlus += file.plus ?? 0;
    totalMinus += file.minus ?? 0;
  }

  return (
    <div className="right-overview">
      <nav className="overview-nav" aria-label="概览导航">
        {navTabs.map(tab => {
          const badge = badges?.[tab];
          return (
            <button
              key={tab}
              type="button"
              className="overview-nav-row"
              onClick={() => onSelectTab(tab)}
            >
              <span className="overview-nav-icon">{navIcon(tab)}</span>
              <span className="overview-nav-label">{PANEL_LABELS[tab]}</span>
              {tab === "changes" && (totalPlus > 0 || totalMinus > 0) ? (
                <span className="overview-diff-stat" aria-label={`新增 ${totalPlus} 行，删除 ${totalMinus} 行`}>
                  <ins>+{totalPlus}</ins>
                  <del>-{totalMinus}</del>
                </span>
              ) : tab === "changes" && changedFiles.length > 0 ? (
                <span className="overview-count-pill">{changedFiles.length}</span>
              ) : null}
              {tab === "todo" && !!badge && (
                <span className="overview-count-pill is-accent">{badge}</span>
              )}
              {tab === "run" && runStatus === "running" && (
                <span className="overview-phase-spinner" aria-label="运行中" />
              )}
              {tab === "plugins" && (
                <span className="overview-nav-trail">
                  {mcpActiveCount > 0 && <span className="overview-count-pill">{mcpActiveCount}</span>}
                  <ChevronRightIcon size={14} aria-hidden="true" />
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <section className="overview-section" aria-label="子智能体">
        <button
          type="button"
          className="overview-section-head"
          aria-expanded={subagents.length > 0 && subagentsOpen}
          disabled={subagents.length === 0}
          onClick={() => setSubagentsOpen(open => !open)}
        >
          <span className="overview-section-title">子智能体</span>
          <span className="overview-count-pill">{subagents.length}</span>
          {subagents.length > 0 && (
            <span className="overview-section-chevron" aria-hidden="true">
              {subagentsOpen ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} />}
            </span>
          )}
        </button>
        {subagents.length > 0 && subagentsOpen && (
          <div className="overview-item-list">
            {subagents.map(item => (
              <button
                key={item.id}
                type="button"
                className="overview-item-row"
                data-phase={item.phase}
                title={item.title}
                onClick={() => onSelectSubagent(item)}
              >
                <PhaseIcon phase={item.phase} variant="subagent" />
                <span className="overview-item-title">{item.title}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="overview-section" aria-label="后台任务">
        <button
          type="button"
          className="overview-section-head"
          aria-expanded={backgroundTasks.length > 0 && tasksOpen}
          disabled={backgroundTasks.length === 0}
          onClick={() => setTasksOpen(open => !open)}
        >
          <span className="overview-section-title">后台任务</span>
          <span className="overview-count-pill">{backgroundTasks.length}</span>
          {backgroundTasks.length > 0 && (
            <span className="overview-section-chevron" aria-hidden="true">
              {tasksOpen ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} />}
            </span>
          )}
        </button>
        {backgroundTasks.length > 0 && tasksOpen && (
          <div className="overview-item-list">
            {backgroundTasks.map(item => (
              <button
                key={item.id}
                type="button"
                className="overview-item-row"
                data-phase={item.phase}
                title={item.command || item.title}
                onClick={() => onSelectTask(item)}
              >
                <PhaseIcon phase={item.phase} variant="task" />
                <span className="overview-item-title">{item.title}</span>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export function RightPanelItemDetail({
  detail,
  onJumpMessage,
  onJumpThread,
  onOpenTerminal
}: {
  detail: OverviewDetail;
  onJumpMessage?: (index: number) => void;
  onJumpThread?: (threadId: string) => void;
  onOpenTerminal?: () => void;
}) {
  const item = detail.item;
  const duration = formatDuration(item.startedAt, item.endedAt);

  return (
    <div className="overview-detail">
      <div className="overview-detail-meta">
        <span className={`overview-status-chip is-${item.phase}`}>{labels[item.phase]}</span>
        {duration && <span className="overview-detail-duration">{duration}</span>}
        {detail.kind === "subagent" && detail.item.subtitle && (
          <span className="overview-detail-sub">{detail.item.subtitle}</span>
        )}
      </div>

      {detail.kind === "task" && detail.item.command && (
        <div className="overview-detail-block">
          <h4>命令</h4>
          <pre className="overview-detail-pre">{detail.item.command}</pre>
        </div>
      )}

      <div className="overview-detail-block">
        <h4>{detail.kind === "subagent" ? "执行记录" : "输出日志"}</h4>
        {item.detail ? (
          <pre className="overview-detail-pre">{item.detail}</pre>
        ) : (
          <p className="overview-detail-empty">
            {item.phase === "running" ? "正在执行中，等待输出…" : "暂无详细日志。"}
          </p>
        )}
      </div>

      <div className="overview-detail-actions">
        {detail.kind === "subagent" && detail.item.threadId && onJumpThread && (
          <button type="button" className="overview-detail-btn" onClick={() => onJumpThread(detail.item.threadId!)}>
            跳转到该会话
          </button>
        )}
        {item.messageIndex !== undefined && onJumpMessage && (
          <button type="button" className="overview-detail-btn" onClick={() => onJumpMessage(item.messageIndex!)}>
            在对话中定位
          </button>
        )}
        {detail.kind === "task" && onOpenTerminal && (
          <button type="button" className="overview-detail-btn" onClick={onOpenTerminal}>
            打开终端
          </button>
        )}
      </div>
    </div>
  );
}
