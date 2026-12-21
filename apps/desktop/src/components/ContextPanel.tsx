import { useEffect, useMemo, useRef, useState } from "react";
import type { Project, RunState, ThreadItem, TranscriptItem } from "../types/app";
import "./contextPanel.css";

type Props = {
  thread: ThreadItem;
  run: RunState;
  busy: boolean;
  onReset: (summary: string) => void;
};

function estimate(text: string) {
  let units = 0;
  for (const char of text) units += char.charCodeAt(0) < 128 ? 1 : 4;
  return Math.ceil(units / 4);
}

const estimates = new WeakMap<TranscriptItem, number>();
function messageSize(item: TranscriptItem) {
  let size = estimates.get(item);
  if (size === undefined) {
    size = estimate(item.text);
    estimates.set(item, size);
  }
  return size;
}

function analyze(messages: TranscriptItem[], boundary?: string) {
  const index = boundary ? messages.findIndex(item => item.id === boundary) : -1;
  const current = boundary && index < 0 ? [] : messages.slice(index + 1);
  const counts = [0, 0, 0];
  const dialogue: TranscriptItem[] = [];
  let answer = "";
  for (const item of current) {
    if (item.tone === "tool") {
      counts[2] += messageSize(item);
      continue;
    }
    if (item.tone === "user") {
      counts[0] += messageSize(item);
      answer = "";
    } else if (!item.tone || item.tone === "normal") {
      counts[1] += messageSize(item);
      answer = item.text;
    } else continue;
    dialogue.push(item);
  }
  return { total: counts.reduce((a,b)=>a+b,0), counts, dialogue, answer };
}

function extract(dialogue: TranscriptItem[]) {
  const recent = dialogue.length > 8 ? [dialogue[0], ...dialogue.slice(-7)] : dialogue;
  return recent.map(item => {
    const chars = Array.from(item.text.trim());
    const excerpt = chars.length > 420 ? chars.slice(0, 419).join("") + "…" : chars.join("");
    return (item.tone === "user" ? "用户" : item.author || "助手") + "：" + excerpt;
  }).join("\n\n");
}

function percent(used: number, max: number) {
  const value = used * 100 / max;
  return value > 0 && value < 1 ? "<1%" : Math.floor(value) + "%";
}

export function ContextPanel({ thread, run, busy, onReset }: Props) {
  const [confirm, setConfirm] = useState(false);
  const { counts, total, dialogue } = analyze(run.transcript, thread.contextStart);
  const summary = estimate(thread.summary ?? "");
  const usage = run.contextUsage;
  const size = usage?.totalTokens ?? total + summary;
  const capacity = usage?.maxTokens ?? size;
  const rows: [string,number][] = usage
    ? [["已使用",size],["剩余可用",Math.max(0,capacity-size)],["上下文上限",capacity]]
    : [["我的消息",counts[0]],["助手回复",counts[1]],["工具输出",counts[2]],...(summary ? [["历史摘要",summary] as [string,number]] : [])];
  const colors = ["var(--accent-color)", usage ? "var(--usage-track)" : "#8b83de", "#d69346", "#5796ca"];
  const arcs = usage ? rows.slice(0,1) : rows;
  const label = usage ? percent(size,capacity) : size >= 10000 ? (size/1000).toFixed(1)+"k" : size.toLocaleString();
  const high = usage && size >= capacity * .8;
  function compress() {
    const excerpt = [thread.summary, extract(dialogue)].filter(Boolean).join("\n\n");
    onReset(Array.from(excerpt).slice(-3600).join(""));
  }
  return <section className="context-summary">
    <div className="usage-dashboard">
      <div className="usage-ring">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <circle cx="60" cy="60" r="53" stroke="var(--usage-track)" />
          {capacity > 0 && arcs.map(([name,n],i) => {
            const share = Math.min(100,n*100/capacity);
            const offset = arcs.slice(0,i).reduce((sum,row)=>sum+row[1],0)*100/capacity;
            const gap = share < 100 ? Math.min(.8,share/3) : 0;
            return n > 0 && <circle key={name} cx="60" cy="60" r="53" pathLength="100"
              stroke={colors[i]} strokeDasharray={String(share-gap)+" 100"} strokeDashoffset={-offset}/>;
          })}
        </svg>
        <strong>{label}</strong>
        <small>{usage ? "已使用" : "tokens"}</small>
      </div>
      <div className="usage-data">
        <div className="usage-caption"><strong>{usage ? "窗口用量" : "对话构成"}</strong><span>{usage ? "SDK · tokens" : "估算 · tokens"}</span></div>
        <dl>{rows.map(([name,n],i)=><div key={name}>
          <dt><i style={{background:usage && i===2 ? "transparent" : colors[i]}}/>{name}</dt>
          <dd>{n.toLocaleString()}</dd>
        </div>)}</dl>
      </div>
    </div>
    <div className="usage-note" role="status">
      <strong>{confirm ? "清空当前上下文？" : !size ? "还没有对话内容" : high ? "上下文接近上限" : usage ? usage.model : "仅统计可见文本"}</strong>
      <p>{confirm ? "下一条消息将从空白上下文开始，聊天记录仍会保留。" :
        busy ? "任务结束后可管理上下文。" :
        !size ? "发送第一条消息后，用量图会随对话更新。" :
        high ? "可压缩历史对话，保留开头和近期摘录。原记录不变。" :
        usage ? "以上为上一轮结束时的用量。压缩或清空不会删除聊天记录。" :
        "未计入系统提示和附件内容。压缩后保留开头和近期摘录。"}</p>
    </div>
    {(size > 0 || dialogue.length > 0) && !busy && <footer>
      {confirm ? <>
        <button type="button" onClick={()=>setConfirm(false)}>取消</button>
        <button type="button" className="context-danger" onClick={()=>{onReset("");setConfirm(false);}}>确认清空</button>
      </> : <>
        <button type="button" onClick={()=>setConfirm(true)}>清空上下文</button>
        {dialogue.length > 0 && <button type="button" className="context-compress" onClick={compress}>压缩上下文</button>}
      </>}
    </footer>}
  </section>;
}

/**
 * The context entry point: a usage chip next to the composer that opens the panel in place.
 * `open` is lifted so the command palette can expand the same popover.
 */
export function ContextIndicator({ thread, run, busy, open, onOpenChange, onReset }: Props & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const size = useMemo(() => analyze(run.transcript,thread.contextStart).total + estimate(thread.summary ?? ""),
    [thread.contextStart,thread.summary,run.transcript]);
  const label = size > 999 ? (size/1000).toFixed(1)+"k" : String(size);
  const usage = run.contextUsage;
  // Same threshold the panel uses, so the chip and the panel agree on "nearly full".
  const high = !!usage && usage.totalTokens >= usage.maxTokens * .8;

  function dismiss() {
    onOpenChange(false);
    trigger.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: Event) {
      if (event.target instanceof Node && !wrapper.current?.contains(event.target)) onOpenChange(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      dismiss();
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  return <div className="context-launcher" ref={wrapper}>
    <button ref={trigger} className={high ? "wb-launch context-high" : "wb-launch"} type="button"
      aria-expanded={open} aria-haspopup="dialog"
      title={usage?"上一轮上下文用量":"对话文本估算"} onClick={()=>onOpenChange(!open)}>
      上下文{usage ? " "+percent(usage.totalTokens,usage.maxTokens) : size ? " ≈"+label : ""}
    </button>
    {open && <div className="context-popover" role="dialog" aria-label="上下文">
      <ContextPanel thread={thread} run={run} busy={busy}
        onReset={summary => { onReset(summary); onOpenChange(false); }} />
    </div>}
  </div>;
}
