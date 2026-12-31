import { useEffect, useMemo, useRef, useState } from "react";
import type { ContextCategory } from "@app/protocol";
import type { RunState, ThreadItem, TranscriptItem } from "../types/app";
import "./contextPanel.css";

type Props = {
  thread: ThreadItem;
  run: RunState;
  busy: boolean;
  onReset: (summary: string) => void;
};

export function estimate(text: string) {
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

const CATEGORY_LABELS: Record<string, string> = {
  "Messages": "消息", "MCP tools": "MCP 工具", "System tools": "系统工具", "System prompt": "系统提示",
  "Skills": "技能", "Memory files": "记忆文件", "Custom agents": "自定义代理", "Free space": "剩余空间",
  "Autocompact buffer": "自动压缩缓冲", "Added since update": "更新后新增"
};
const SERIES_COLORS = ["#3b82f6", "#f97316", "#10b981", "#8b5cf6", "#ec4899", "#eab308", "#06b6d4", "#84cc16"];

function fmt(n: number) {
  if (n >= 10000) return Math.round(n / 1000) + "K";
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, "") + "K";
  return String(n);
}
function share(n: number, total: number) {
  if (!(total > 0) || n <= 0) return "0%";
  const v = n * 100 / total;
  return v < 0.1 ? "<0.1%" : (v < 10 ? v.toFixed(1) : String(Math.round(v))) + "%";
}

type Row = { name: string; tokens: number; color: string; muted?: boolean; deferred?: boolean };

function buildRows(categories: ContextCategory[]): Row[] {
  let series = 0;
  return categories.filter(item => item.tokens > 0).map(item => {
    const label = CATEGORY_LABELS[item.name] ?? item.name;
    if (item.deferred) return { name: label, tokens: item.tokens, color: "var(--usage-muted)", deferred: true };
    if (item.name === "Free space") return { name: label, tokens: item.tokens, color: "var(--usage-free)", muted: true };
    if (item.name === "Autocompact buffer") return { name: label, tokens: item.tokens, color: "var(--usage-muted)", muted: true };
    return { name: label, tokens: item.tokens, color: SERIES_COLORS[series++ % SERIES_COLORS.length] };
  });
}

export function ContextPanel({ thread, run, busy, onReset }: Props) {
  const [confirm, setConfirm] = useState(false);
  const { counts, total, dialogue } = analyze(run.transcript, thread.contextStart);
  const summary = estimate(thread.summary ?? "");
  const usage = run.contextUsage;
  const size = usage?.totalTokens ?? total + summary;
  const capacity = usage?.maxTokens ?? size;
  const high = !!usage && size >= capacity * .8;
  const rows: Row[] = usage?.categories?.length ? buildRows(usage.categories)
    : usage ? [
      { name: "已使用", tokens: size, color: SERIES_COLORS[0] },
      { name: "剩余空间", tokens: Math.max(0, capacity - size), color: "var(--usage-free)", muted: true }
    ] : [
      { name: "我的消息", tokens: counts[0], color: SERIES_COLORS[0] },
      { name: "助手回复", tokens: counts[1], color: SERIES_COLORS[3] },
      { name: "工具输出", tokens: counts[2], color: SERIES_COLORS[1] },
      ...(summary ? [{ name: "历史摘要", tokens: summary, color: SERIES_COLORS[2] }] : [])
    ].filter(row => row.tokens > 0);
  const active = rows.filter(row => !row.deferred);
  const deferred = rows.filter(row => row.deferred);
  const segments = active.filter(row => !row.muted || row.name === "自动压缩缓冲");
  const barTotal = usage ? capacity : size;
  function compress() {
    const excerpt = [thread.summary, extract(dialogue)].filter(Boolean).join("\n\n");
    onReset(Array.from(excerpt).slice(-3600).join(""));
  }
  return <section className="context-summary">
    <h3 className="ctx-title">上下文</h3>
    <div className="ctx-headline">
      <span>{usage ? <><strong>{percent(size, capacity)}</strong> 已使用</> : <><strong>≈{fmt(size)}</strong> tokens</>}</span>
      <small>{usage ? fmt(size) + " / " + fmt(capacity) : "对话文本估算"}</small>
    </div>
    <div className="ctx-bar" role="img" aria-label={usage ? "上下文窗口用量" : "对话构成"}>
      {barTotal > 0 && segments.map(row => <i key={row.name} title={row.name + " · " + fmt(row.tokens)}
        style={{ width: Math.max(.4, row.tokens * 100 / barTotal) + "%", background: row.color }} />)}
    </div>
    {rows.length > 0 && <ul className="ctx-legend">
      {active.map(row => <li key={row.name}>
        <i style={{ background: row.color }} /><span>{row.name}</span>
        <em>{fmt(row.tokens)}</em><b>{share(row.tokens, barTotal)}</b>
      </li>)}
      {deferred.length > 0 && <li className="ctx-gap" aria-hidden="true" />}
      {deferred.map(row => <li key={row.name} className="ctx-deferred">
        <i style={{ background: row.color }} /><span>{row.name}</span><em>{fmt(row.tokens)}</em><b>—</b>
      </li>)}
    </ul>}
    <div className={high ? "usage-note ctx-warn" : "usage-note"} role="status">
      <strong>{confirm ? "清空当前上下文？" : !size ? "还没有对话内容" : high ? "上下文接近上限" : usage ? usage.model : "仅统计可见文本"}</strong>
      <p>{confirm ? "下一条消息将从空白上下文开始，聊天记录仍会保留。" :
        busy ? "任务结束后可管理上下文。" :
        !size ? "发送第一条消息后，用量会随对话更新。" :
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
  const usage = run.contextUsage?.maxTokens ? run.contextUsage : undefined;
  const caption = usage ? percent(usage.totalTokens, usage.maxTokens) : size ? "≈" + label : "";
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

  const fillPct = usage ? Math.min(100, Math.round(100 * usage.totalTokens / usage.maxTokens)) : size ? Math.min(100, Math.max(4, Math.round(size / 2000))) : 0;

  return <div className="context-launcher" ref={wrapper}>
    <button ref={trigger} className={high ? "wb-launch context-high" : "wb-launch"} type="button"
      aria-expanded={open} aria-haspopup="dialog"
      aria-label={caption ? "上下文 " + caption : "上下文"}
      title={usage ? "上一轮上下文用量 " + caption : size ? "对话文本估算 " + caption + " tokens" : "上下文"}
      onClick={()=>onOpenChange(!open)}>
      <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
        <circle cx="10" cy="10" r="8" opacity=".2" />
        <circle cx="10" cy="10" r="8" transform="rotate(-90 10 10)" pathLength="100" strokeDasharray={fillPct + " 100"} />
      </svg>
    </button>
    {open && <div className="context-popover" role="dialog" aria-label="上下文">
      <ContextPanel thread={thread} run={run} busy={busy}
        onReset={summary => { onReset(summary); onOpenChange(false); }} />
    </div>}
  </div>;
}
