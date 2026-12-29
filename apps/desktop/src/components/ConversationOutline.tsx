import { useEffect, useMemo, useRef, useState } from "react";
import type { TranscriptItem } from "../types/app";
import "./conversationOutline.css";

export type OutlineEntry = {
  index: number;
  turn: number;
  title: string;
  tools: number;
  plus: number;
  minus: number;
  hasError: boolean;
};

export function buildConversationOutline(messages: TranscriptItem[]): OutlineEntry[] {
  const entries: OutlineEntry[] = [];
  for (let i = 0; i < messages.length; i++) {
    const item = messages[i]!;
    if (item.tone !== "user") continue;
    const text = item.text.replace(/\s+/g, " ").trim();
    const title = text.length > 68 ? `${text.slice(0, 68)}…` : (text || "（附带文件）");
    let tools = 0;
    let plus = 0;
    let minus = 0;
    let hasError = false;
    for (let j = i + 1; j < messages.length; j++) {
      const next = messages[j]!;
      if (next.tone === "user") break;
      if (next.tool) {
        tools += 1;
        plus += next.tool.plus ?? 0;
        minus += next.tool.minus ?? 0;
      }
      if (next.tone === "error") hasError = true;
    }
    entries.push({
      index: i,
      turn: entries.length + 1,
      title,
      tools,
      plus,
      minus,
      hasError
    });
  }
  return entries;
}

type ConversationOutlineProps = {
  messages: TranscriptItem[];
  onJump: (messageIndex: number) => void;
};

export function ConversationOutline({ messages, onJump }: ConversationOutlineProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  const entries = useMemo(() => buildConversationOutline(messages), [messages]);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return entries;
    return entries.filter(entry => entry.title.toLowerCase().includes(needle));
  }, [entries, query]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  if (entries.length < 2) return null;

  return (
    <div className="conversation-outline" ref={root}>
      <button
        ref={trigger}
        type="button"
        className={`outline-trigger ${open ? "active" : ""}`}
        aria-label="提问大纲"
        aria-expanded={open}
        aria-haspopup="dialog"
        title={`提问大纲（共 ${entries.length} 轮）`}
        onClick={() => setOpen(value => !value)}
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
          <path d="M5.5 4h8M5.5 8h8M5.5 12h6M2.5 4h.01M2.5 8h.01M2.5 12h.01" />
        </svg>
        <span>{entries.length}</span>
      </button>

      {open && (
        <div className="outline-popover" role="dialog" aria-label="提问大纲">
          <header className="outline-head">
            <strong>提问大纲</strong>
            <small>共 {entries.length} 轮</small>
          </header>
          {entries.length >= 6 && (
            <input
              type="search"
              className="outline-search"
              placeholder="筛选提问…"
              aria-label="筛选提问"
              value={query}
              onChange={event => setQuery(event.target.value)}
            />
          )}
          <ul className="outline-list">
            {filtered.length > 0 ? filtered.map(entry => (
              <li key={entry.index}>
                <button
                  type="button"
                  className="outline-item"
                  onClick={() => {
                    setOpen(false);
                    onJump(entry.index);
                  }}
                >
                  <span className="outline-num">{entry.turn}</span>
                  <span className="outline-copy">
                    <span className="outline-title">{entry.title}</span>
                    {(entry.plus > 0 || entry.minus > 0 || entry.tools > 0 || entry.hasError) && (
                      <span className="outline-meta">
                        {entry.hasError && <em className="outline-error">失败</em>}
                        {entry.tools > 0 && <span>{entry.tools} 步</span>}
                        {(entry.plus > 0 || entry.minus > 0) && (
                          <span className="outline-diff">
                            <ins>+{entry.plus}</ins>
                            <del>-{entry.minus}</del>
                          </span>
                        )}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            )) : (
              <li className="outline-empty">没有匹配的提问</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
