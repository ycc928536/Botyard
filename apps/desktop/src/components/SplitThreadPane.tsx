import { useEffect, useRef, useState } from "react";
import type { PermissionMode } from "@app/protocol";
import type { RunState, ThreadItem } from "../types/app";
import type { Bot } from "../utils/bots";
import type { TeamProgress } from "./TeamPanel";
import type { FileReference } from "../utils/openEditor";
import { activityFor } from "../utils/activity";
import { BotAvatar } from "./BotAvatar";
import { Composer } from "./Composer";
import { ContextIndicator } from "./ContextPanel";
import { ConversationHistory } from "./ConversationHistory";
import { QuoteSelectionPopover } from "./QuoteSelectionPopover";
import { GroupAvatar } from "./GroupAvatar";
import { FolderIcon, XIcon } from "./Icons";
import { RunProgress, RunSummary } from "./RunFooter";
import { TaskChecklist } from "./TaskChecklist";
import { Welcome } from "./Welcome";
import "./splitPane.css";

type SplitThreadPaneProps = {
  thread: ThreadItem;
  workspaceName: string;
  cwd?: string;
  branch?: string;
  runtime: "sdk" | "codex" | "agy";
  modelLabel: string;
  modelDetail: string;
  runState: RunState;
  progress?: TeamProgress;
  streamPhase: "idle" | "thinking" | "generating";
  lastEventAt: () => number | undefined;
  bot?: Bot;
  bots: Bot[];
  botEmoji: Record<string, string>;
  standalone: boolean;
  draft: string;
  references: string[];
  permissionMode: PermissionMode;
  onDraftChange: (value: string) => void;
  onAddContext: (ref: string) => void;
  onRemoveContext: (ref: string) => void;
  onPermissionModeChange: (mode: PermissionMode) => void;
  onOpenModelSwitch: (anchor?: HTMLElement | null) => void;
  onSubmit: () => void;
  onStop: () => void;
  onPromote: () => void;
  onClose: () => void;
  onResetContext: (summary: string) => void;
  onOpenFile: (ref: FileReference) => void;
  onOpenTerminal?: () => void;
  onOpenEditor?: () => void;
};

export function SplitThreadPane({
  thread,
  workspaceName,
  cwd,
  branch,
  runtime,
  modelLabel,
  modelDetail,
  runState,
  progress,
  streamPhase,
  lastEventAt,
  bot,
  bots,
  botEmoji,
  standalone,
  draft,
  references,
  permissionMode,
  onDraftChange,
  onAddContext,
  onRemoveContext,
  onPermissionModeChange,
  onOpenModelSwitch,
  onSubmit,
  onStop,
  onPromote,
  onClose,
  onResetContext,
  onOpenFile,
  onOpenTerminal,
  onOpenEditor
}: SplitThreadPaneProps) {
  const scrollRef = useRef<HTMLElement | null>(null);
  const [contextOpen, setContextOpen] = useState(false);
  const busy = runState.status === "running" || runState.status === "queued";
  const welcome = runState.status === "idle" && runState.transcript.length <= 1 && !runState.transcript.some(item => item.tone === "user");
  const team = thread.team;
  const chatOnly = standalone || !!bot?.noTools;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distance < 120) el.scrollTop = el.scrollHeight;
  }, [runState.transcript, runState.status]);

  const runtimeCaption = runtime === "codex" ? "Codex" : runtime === "agy" ? "Antigravity" : "Claude";

  return (
    <section
      className="split-thread-pane"
      data-runtime={runtime}
      data-welcome={welcome}
      aria-label={`分屏会话 ${thread.title}`}
    >
      <header className="split-pane-header" title={cwd ?? workspaceName}>
        <div className="split-pane-title">
          {team ? (
            <GroupAvatar
              className="topbar-avatar group-avatar"
              members={[...new Set([team.coordinatorId, ...team.memberIds])].map(id => bots.find(b => b.id === id) ?? { name: id })}
            />
          ) : bot ? (
            <BotAvatar name={bot.name} emoji={bot.emoji} className="topbar-avatar" />
          ) : (
            <FolderIcon size={13} className="topbar-folder-icon" aria-hidden="true" />
          )}
          <span className="split-pane-ws">{workspaceName}{branch && " · " + branch}</span>
          <span className="title-sep" aria-hidden="true">/</span>
          <strong>{thread.title}</strong>
          <em className="split-pane-runtime">{runtimeCaption}</em>
        </div>

        <div className="split-pane-actions">
            {onOpenTerminal && (
              <button
                type="button"
                className="split-pane-btn"
                aria-label="在终端中打开分屏目录"
                title="在终端中打开分屏目录"
                onClick={onOpenTerminal}
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 4.5l3.5 3.5L3 11.5M8 12h5" />
                </svg>
              </button>
            )}
            {onOpenEditor && (
              <button
                type="button"
                className="split-pane-btn"
                aria-label="在外部编辑器中打开分屏目录"
                title="在外部编辑器中打开分屏目录"
                onClick={onOpenEditor}
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5M9 3l-2 10" />
                </svg>
              </button>
            )}

          <button
            type="button"
            className="split-pane-btn"
            aria-label="切换为主会话"
            title="切换为主会话（交换左右窗口）"
            onClick={onPromote}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9.5 2.5h4v4M13.5 2.5L8.5 7.5M6.5 13.5h-4v-4M2.5 13.5l5-5" />
            </svg>
          </button>
          <button
            type="button"
            className="split-pane-btn"
            aria-label="关闭分屏会话"
            title="关闭分屏"
            onClick={onClose}
          >
            <XIcon size={14} aria-hidden="true" />
          </button>
        </div>
      </header>

      <section
        className={team ? "conversation group-chat" : "conversation"}
        aria-label="分屏对话内容"
        ref={scrollRef}
      >
        {welcome ? (
          <div className="welcome-stage">
            <Welcome
              title={team?.name ?? bot?.name ?? thread.title}
              project={workspaceName}
              cwd={cwd}
              branch={branch}
              onOpenTerminal={onOpenTerminal}
              onOpenEditor={onOpenEditor}
            />
          </div>
        ) : null}

        <ConversationHistory
          key={thread.id}
          messages={runState.transcript}
          running={busy}
          collapsible={!!team}
          botEmoji={botEmoji}
          onOpenFile={onOpenFile}
        />

        <TaskChecklist tasks={activityFor(runState, progress).tasks} />

        {runState.status === "running" && !runState.pendingApprovalId ? (
          <RunProgress
            key={thread.id}
            thinking={streamPhase === "thinking"}
            since={runState.runStartedAt}
            lastEventAt={lastEventAt}
            toolRunning={runState.transcript.some(item => item.tool?.status === "running" && (item.tool.startedAt ?? 0) >= (runState.runStartedAt ?? 0))}
            onStop={onStop}
            onShowDetails={onPromote}
          />
        ) : runState.lastRun && runState.status !== "idle" && !busy ? (
          <RunSummary run={runState.lastRun} filesListed={false} />
        ) : null}
      </section>

      <QuoteSelectionPopover
        containerRef={scrollRef}
        disabled={!!runState.pendingApprovalId}
        onQuote={quoted => {
          onDraftChange(draft.trim() ? `${draft.trimEnd()}\n\n${quoted}` : quoted);
        }}
      />

      <div className="composer-stack split-composer-stack">
        <Composer
          contextIndicator={<ContextIndicator
              key={thread.id}
              thread={thread}
              run={runState}
              busy={busy}
              open={contextOpen}
              onOpenChange={setContextOpen}
              onReset={onResetContext}
            />}
          key={thread.id}
          cwd={cwd}
          value={draft}
          contextReferences={references}
          disabled={!!runState.pendingApprovalId}
          stopLabel={runState.status === "queued" ? "取消排队" : "停止生成"}
          onStop={busy ? onStop : undefined}
          modelLabel={modelLabel}
          modelDetail={modelDetail}
          chatOnly={chatOnly}
          permissionMode={permissionMode}
          onChange={onDraftChange}
          onAddContext={onAddContext}
          onRemoveContext={onRemoveContext}
          onOpenModelSwitch={onOpenModelSwitch}
          onPermissionModeChange={onPermissionModeChange}
          onSubmit={onSubmit}
        />
      </div>
    </section>
  );
}
