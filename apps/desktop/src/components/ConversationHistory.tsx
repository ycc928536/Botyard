import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { TranscriptItem } from "../types/app";
import { isApprovalMessage } from "../utils/markdown";
import { TranscriptMessage } from "./TranscriptMessage";
import { ToolCallRow, summarizeToolCalls } from "./ToolCallRow";
import { ActivityIcon, ChevronRightIcon } from "./Icons";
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
};

export function ConversationHistory({ focusIndex, messages, running, collapsible, botEmoji, onEdit, onRetry, initialFirst, onPage }: HistoryProps) {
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
    if (index - start === 1 && message.tool) {
      rows.push(<div key={message.id} className="history-tools single"><ToolCallRow call={message.tool} active={running} index={start} /></div>);
    } else if (index - start === 1) {
      rows.push(<TranscriptMessage key={message.id} message={message} index={start}
        collapsible={collapsible} latest={running && start === messages.length - 1} />);
    } else {
      rows.push(<ToolGroup focusIndex={focusIndex} key={message.id} messages={messages.slice(start, index)}
        running={running && index === messages.length} active={running} start={start} collapsible={collapsible} />);
    }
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

function ToolGroup({ focusIndex, messages, start, running, active, collapsible }: HistoryProps & { start: number; active: boolean }) {
  const [manual, setManual] = useState<boolean | undefined>(focusIndex!==undefined && focusIndex>=start && focusIndex<start+messages.length ? true : undefined);
  const calls = messages.flatMap(message => message.tool ? [message.tool] : []);
  const legacy = messages.length - calls.length;
  const failed = calls.filter(call => call.status === "error").length;
  // Live groups stay open so progress is visible; finished ones fold into a one-line summary.
  // In a group chat tool records are noise between member replies: folded until the user opens them.
  // Failures open the group too, so the failing call is visible without a click.
  const expanded = manual ?? (collapsible ? false : running || failed > 0 || messages.length <= 3);
  const summary = calls.length ? summarizeToolCalls(calls, legacy) : `${messages.length} 条工具记录`;
  return <section className="history-tools">
    <button type="button" aria-expanded={expanded} onClick={() => setManual(!expanded)}>
      <ChevronRightIcon size={13} aria-hidden="true" />
      <ActivityIcon size={15} aria-hidden="true" />
      <strong>{summary}</strong>
      {failed > 0 && <em className="history-tools-failed">{failed} 项失败</em>}
      {running && <span>运行中</span>}
    </button>
    {expanded && <div className="history-tools-list">
      {messages.map((message, index) => message.tool
        ? <ToolCallRow key={message.id} call={message.tool} active={active} index={start + index} />
        : <TranscriptMessage key={message.id} message={message} index={start + index} />)}
    </div>}
  </section>;
}
