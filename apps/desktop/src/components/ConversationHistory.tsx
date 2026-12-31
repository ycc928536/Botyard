import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ToolCall, TranscriptItem } from "../types/app";
import type { FileReference } from "../utils/openEditor";
import { isApprovalMessage } from "../utils/markdown";
import { AssistantHeading, TranscriptMessage } from "./TranscriptMessage";
import { ToolHistoryList } from "./ToolHistoryList";
import { summarizeToolCalls } from "./ToolCallRow";
import { ChevronRightIcon } from "./Icons";
import "./conversationHistory.css";

const PAGE_SIZE = 80;
const defaultAssistant = Symbol("assistant");

function isReply(message: TranscriptItem) {
  return (!message.tone || message.tone === "normal") && !isApprovalMessage(message.text);
}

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
  retryWeb?: (url:string) => void;
  onCompare?:(index:number)=>void;
  onQuote?: (text:string) => void;
  onRetry?: () => void;
  onFork?: (index: number) => void;
  onSwitchModelRetry?: () => void;
  switchModelLabel?: string;
  /** Offered on the error that ended the latest turn; earlier runs keep no record. */
  onShowDetails?: () => void;
  onOpenFile?: (ref: FileReference) => void;
};

export const ConversationHistory = memo(function ConversationHistory({ focusIndex, messages, running, collapsible, botEmoji, onEdit, retryWeb, onCompare, onQuote, onRetry, onFork, onSwitchModelRetry, switchModelLabel, onShowDetails, onOpenFile, initialFirst, onPage }: HistoryProps) {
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

  const end=Math.min(messages.length,first+PAGE_SIZE*3);
  const startNode=useRef<HTMLButtonElement>(null);
  const endNode=useRef<HTMLButtonElement>(null);
  const point=useRef<{index:string;top:number;el:HTMLElement}|undefined>(undefined);
  function shift(delta:number){
    const el=(startNode.current||endNode.current)?.closest<HTMLElement>(".conversation");
    if(el){
      const top=el.getBoundingClientRect().top;
      const visible=Array.from(el.querySelectorAll<HTMLElement>("[data-message-index]")).find(row=>row.getBoundingClientRect().bottom>top);
      if(visible)point.current={index:visible.dataset.messageIndex!,top:visible.getBoundingClientRect().top,el};
    }
    const next=Math.max(0,Math.min(messages.length-PAGE_SIZE,first+delta));
    onPage?.(next);setFirstLoaded(next);
  }
  useLayoutEffect(()=>{
    const previous=point.current;
    point.current=undefined;
    if(!previous)return;
    const row=previous.el.querySelector<HTMLElement>('[data-message-index="'+previous.index+'"]');
    if(row)previous.el.scrollTop+=row.getBoundingClientRect().top-previous.top;
  },[first]);
  useEffect(()=>{
    if(messages.length<=PAGE_SIZE*3||typeof IntersectionObserver==="undefined")return;
    const el=(startNode.current||endNode.current)?.closest<HTMLElement>(".conversation");
    if(!el)return;
    const observer=new IntersectionObserver(entries=>{
      for(const e of entries)if(e.isIntersecting){
        if(e.target===startNode.current&&el.scrollTop<100)shift(-PAGE_SIZE);
        else if(e.target===endNode.current)shift(PAGE_SIZE);
      }
    },{root:el,rootMargin:"60px"});
    if(startNode.current)observer.observe(startNode.current);
    if(endNode.current)observer.observe(endNode.current);
    return ()=>observer.disconnect();
  },[first,end,messages.length]);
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

  let errorIndex = messages.length - 1;
  while (errorIndex >= first && !["error", "user"].includes(messages[errorIndex].tone ?? "")) errorIndex--;

  const rows: ReactNode[] = [];
  let previousAuthor: string | typeof defaultAssistant | undefined;
  let stepLabel: string | undefined;
  for (let index = first; index < end;) {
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
      // A legacy transcript may start with a system introduction that has no tone.
      const fallback = !collapsible && (index > 0 || message.tone === "normal") ? defaultAssistant : undefined;
      const author = isReply(message) ? (message.author ?? fallback) : undefined;
      rows.push(<TranscriptMessage key={message.id} message={message} index={index}
        onEdit={message.tone === "user" ? onEdit : undefined}
        onCompare={onCompare} onQuote={onQuote}
        onRetry={index === retryIndex ? onRetry : undefined}
        onFork={!running && isReply(message) ? onFork : undefined}
        onSwitchModelRetry={index === retryIndex && message.tone === "error" ? onSwitchModelRetry : undefined}
        switchModelLabel={switchModelLabel}
        onShowDetails={index === errorIndex && message.tone === "error" ? onShowDetails : undefined}
        onOpenFile={onOpenFile}
        continuation={!!author && author === previousAuthor && !stepLabel} stepLabel={stepLabel}
        emoji={message.botId ? botEmoji?.[message.botId] : undefined}
        collapsible={collapsible} latest={stepLabel === "协调总结" || (running && index === messages.length - 1)} />);
      previousAuthor = author;
      stepLabel = undefined;
      index++;
      continue;
    }
    const start = index;
    while (index<end && messages[index]?.tone === "tool") index++;
    // A turn can start with file reads. Use its recorded speaker, even if the model has since changed.
    const next = messages[index];
    if (!collapsible && !previousAuthor && next && !next.botId && !next.subagent && isReply(next)) {
      rows.push(<AssistantHeading key={"heading-" + message.id} author={next.author} meta={next.meta} />);
      previousAuthor = next.author ?? defaultAssistant;
    }
    rows.push(<ToolGroup retryWeb={retryWeb} focusIndex={focusIndex} key={message.id} messages={messages.slice(start, index)}
      running={running && index === messages.length} active={running} start={start} collapsible={collapsible} />);
  }

  return <>
    {first > 0 && <button type="button" className="history-earlier" ref={startNode} onClick={event => {
      if(messages.length>PAGE_SIZE*3){shift(-PAGE_SIZE);return}
      const element = event.currentTarget.closest<HTMLElement>(".conversation");
      if (element) anchor.current = { element, bottom: element.scrollHeight - element.scrollTop };
      const next = Math.max(0, first - PAGE_SIZE);
      onPage?.(next);
      setFirstLoaded(next);
    }}>加载更早的消息 <span>剩余 {first} 条</span></button>}
    {rows}
    {end<messages.length&&<button type="button" ref={endNode} className="history-earlier" onClick={()=>shift(PAGE_SIZE)}>加载后续消息 · {messages.length-end}</button>}
  </>;
});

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

const ToolGroup = memo(function ToolGroup({ retryWeb, focusIndex, messages, start, running, active }: HistoryProps & { start: number; active: boolean }) {
  const focused = focusIndex !== undefined && focusIndex >= start && focusIndex < start + messages.length;
  const [manual, setManual] = useState<boolean | undefined>(focused ? true : undefined);
  const [now, setNow] = useState<number>(() => Date.now());
  const calls = messages.flatMap(message => message.tool ? [message.tool] : []);
  const legacy = messages.length - calls.length;
  const failed = calls.filter(call => call.status === "error").length;
  let totalPlus = 0;
  let totalMinus = 0;
  for (const call of calls) {
    totalPlus += call.plus ?? 0;
    totalMinus += call.minus ?? 0;
  }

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
      <ChevronRightIcon size={13} className="history-tools-chevron" aria-hidden="true" />
      <span className="history-tools-summary">{summary}</span>
      {(totalPlus > 0 || totalMinus > 0) && (
        <span className="history-tools-diff" aria-label={`新增 ${totalPlus} 行，删除 ${totalMinus} 行`}>
          <ins>+{totalPlus}</ins>
          <del>-{totalMinus}</del>
        </span>
      )}
      {duration && <span className="history-tools-duration">{duration}</span>}
      {failed > 0 && <em className="history-tools-failed">{failed} 项失败</em>}
      {running && <span className="history-tools-live">运行中</span>}
    </button>
    {expanded && <div className="history-tools-list">
      <ToolHistoryList messages={messages} start={start} active={active} focusIndex={focusIndex} retryWeb={retryWeb}/>
    </div>}
  </section>;
}, (prev, next) =>
  prev.start === next.start &&
  prev.running === next.running &&
  prev.active === next.active &&
  prev.focusIndex === next.focusIndex &&
  prev.retryWeb === next.retryWeb &&
  prev.messages.length === next.messages.length &&
  prev.messages.every((item, idx) => item === next.messages[idx])
);
