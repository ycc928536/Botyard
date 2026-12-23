import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ToolCall, TranscriptItem } from "../types/app";
import type { FileReference } from "../utils/openEditor";
import { isApprovalMessage } from "../utils/markdown";
import { TranscriptMessage } from "./TranscriptMessage";
import { ToolCallRow, summarizeToolCalls } from "./ToolCallRow";
import { ChevronRightIcon } from "./Icons";
import "./conversationHistory.css";

const PAGE_SIZE = 80;

type HistoryProps = {
  focusIndex?:number;
  initialFirst?: number;
  onPage?: (first: number) => void;
  messages: TranscriptItem[];
  running: boolean;
  collapsible?: boolean;
  /** Emoji avatar per bot id, for group chat messages. */
  botEmoji?: Record<string, string>;
  onEdit?: (message: TranscriptItem) => void;
  onRetry?: () => void;
  onOpenFile?: (ref: FileReference) => void;
};

export function ConversationHistory({ focusIndex, messages, running, collapsible, botEmoji, onEdit, onRetry, onOpenFile, initialFirst, onPage }: HistoryProps) {
  const [firstLoaded, setFirstLoaded] = useState<number | undefined>(initialFirst);
  const anchor = useRef<{ element: HTMLElement; bottom: number } | null>(null);
  const first = Math.min(firstLoaded ?? Infinity, Math.max(0, messages.length - PAGE_SIZE));

  useLayoutEffect(() => {
    if (!anchor.current) return;
    const { element, bottom } = anchor.current;
    anchor.current = null;
    // Restore the distance to the bottom before paint, even with smooth scrolling enabled.
    const previous = element.style.scrollBehavior;
    element.style.scrollBehavior = "auto";
    element.scrollTop = element.scrollHeight - bottom;
    element.style.scrollBehavior = previous;
  }, [firstLoaded]);

  let retryIndex = -1;
  if (!running && onRetry) {
    for (let i = messages.length - 1; i >= first; i--) {
      const item = messages[i];
      if (item.tone === "user") break;
      if (item.tone === "tool" || item.tone === "subtle") continue;
      if (item.tone === "error" || (item.text.trim() && !isApprovalMessage(item.text))) {
        retryIndex = i;
        break;
      }
    }
  }

  const rows: ReactNode[] = [];
  let previousAuthor: string | undefined;
  let stepLabel: string | undefined;
  for (let index = first; index < messages.length;) {
    const message = messages[index];
    if (message.tone !== "tool") {
      // Keep standalone progress visible until the matching member actually replies.
      if (collapsible && message.tone === "subtle") {
        const next = messages[index + 1];
        const prefix = next?.author && next.author + " · ";
        if (prefix && (!next.tone || next.tone === "normal") && message.text.startsWith(prefix)) {
          const suffix = message.text.slice(prefix.length);
          if (/^(?:(?:临时成员 · )?\d+\/\d+|协调总结)$/.test(suffix)) {
            stepLabel = suffix;
            index++;
            continue;
          }
        }
      }
      // Consecutive replies from the same bot (tool records in between) share one header.
      const author = !message.tone || message.tone === "normal" ? message.author : undefined;
      rows.push(<TranscriptMessage key={message.id} message={message} index={index}
        onEdit={message.tone === "user" ? onEdit : undefined}
        onRetry={index === retryIndex ? onRetry : undefined}
        onOpenFile={onOpenFile}
        continuation={!!author && author === previousAuthor && !stepLabel} stepLabel={stepLabel}
        emoji={message.botId ? botEmoji?.[message.botId] : undefined}
        collapsible={collapsible} latest={running && index === messages.length - 1} />);
      previousAuthor = author;
      stepLabel = undefined;
      index++;
      continue;
    }
    const start = index;
    while (messages[index]?.tone === "tool") index++;
    rows.push(<ToolGroup focusIndex={focusIndex} key={message.id} messages={messages.slice(start, index)}
      running={running && index === messages.length} active={running} start={start} collapsible={collapsible} />);
  }

  return <>
    {first > 0 && <button type="button" className="history-earlier" onClick={event => {
      const element = event.currentTarget.closest<HTMLElement>(".conversation");
      if (element) anchor.current = { element, bottom: element.scrollHeight - element.scrollTop };
      const next = Math.max(0, first - PAGE_SIZE);
      onPage?.(next);
      setFirstLoaded(next);
    }}>加载更早的消息 <span>剩余 {first} 条</span></button>}
    {rows}
  </>;
}

function formatGroupDuration(calls: ToolCall[], liveNow?: number): string | undefined {
  let minStart = Infinity;
  let maxEnd = 0;
  for (const call of calls) {
    if (call.startedAt !== undefined && call.startedAt < minStart) minStart = call.startedAt;
    const end = call.endedAt ?? (call.status === "running" ? liveNow : undefined);
    if (end !== undefined && end > maxEnd) maxEnd = end;
  }
  if (!Number.isFinite(minStart) || maxEnd <= minStart) return undefined;
  const seconds = Math.max(1, Math.round((maxEnd - minStart) / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function ToolGroup({ focusIndex, messages, start, running, active }: HistoryProps & { start: number; active: boolean }) {
  const focused = focusIndex !== undefined && focusIndex >= start && focusIndex < start + messages.length;
  const [manual, setManual] = useState<boolean | undefined>(focused ? true : undefined);
  const [now, setNow] = useState<number>(() => Date.now());
  const calls = messages.flatMap(message => message.tool ? [message.tool] : []);
  const legacy = messages.length - calls.length;
  const failed = calls.filter(call => call.status === "error").length;

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running]);

  // Always collapsed by default (even while running or for single script/command calls)
  // so execution logs stay compact until the user explicitly clicks to expand.
  const expanded = manual ?? focused;
  const summary = calls.length ? summarizeToolCalls(calls, legacy) : `${messages.length} 条工具记录`;
  const duration = formatGroupDuration(calls, running ? now : undefined);

  return <section className="history-tools" data-running={running || undefined}>
    <button type="button" className="history-tools-toggle" aria-expanded={expanded} onClick={() => setManual(!expanded)}>
      <span className="history-tools-summary">{summary}</span>
      {duration && <span className="history-tools-duration">{duration}</span>}
      {failed > 0 && <em className="history-tools-failed">{failed} 项失败</em>}
      {running && <span className="history-tools-live">运行中</span>}
      <ChevronRightIcon size={12} className="history-tools-chevron" aria-hidden="true" />
    </button>
    {expanded && <div className="history-tools-list">
      {messages.map((message, index) => message.tool
        ? <ToolCallRow key={message.id} call={message.tool} active={active} index={start + index} />
        : <TranscriptMessage key={message.id} message={message} index={start + index} />)}
    </div>}
  </section>;
}
