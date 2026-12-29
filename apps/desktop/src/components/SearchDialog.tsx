import { useEffect, useMemo, useRef, useState } from "react";
import { SearchIcon } from "./Icons";
import "./searchDialog.css";

export type SearchCommand = { label: string; group: string; run: () => void };
type ThreadResult = { id: string; title: string; group: string };
type MessageResult = { threadId: string; index: number; title: string; excerpt: string };
type Row =
  | { kind: "thread"; data: ThreadResult }
  | { kind: "message"; data: MessageResult }
  | { kind: "command"; data: SearchCommand };

function rowKey(row: Row): string {
  return row.kind === "thread" ? "thread:" + row.data.id
    : row.kind === "message" ? "message:" + row.data.threadId + ":" + row.data.index
    : "command:" + row.data.label;
}

const RECENT_THREADS = 8;
const MAX_MESSAGES = 50;
const MESSAGE_DEBOUNCE_MS = 150;

export function SearchDialog({ open, onClose, commands, threads, searchMessages, onOpenThread, initialQuery }: {
  open: boolean; onClose: () => void; commands: SearchCommand[];
  threads: ThreadResult[];
  searchMessages: (terms: string[]) => MessageResult[];
  onOpenThread: (id: string, index?: number) => void;
  initialQuery?: string;
}) {
  if (!open) return null;
  return <SearchDialogContent onClose={onClose} commands={commands} threads={threads}
    searchMessages={searchMessages} onOpenThread={onOpenThread} initialQuery={initialQuery} />;
}

function SearchDialogContent({ onClose, commands, threads, searchMessages, onOpenThread, initialQuery }: {
  onClose: () => void; commands: SearchCommand[]; threads: ThreadResult[];
  searchMessages: (terms: string[]) => MessageResult[];
  onOpenThread: (id: string, index?: number) => void;
  initialQuery?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState(initialQuery ?? "");
  const [selectedKey, setSelectedKey] = useState<string | undefined>(undefined);
  const [messageTerms, setMessageTerms] = useState<string[]>([]);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.querySelector("input")?.focus();
    return () => element.close();
  }, []);

  useEffect(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const timer = setTimeout(() => setMessageTerms(terms), MESSAGE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  const typed = query.trim().length > 0;
  const titleMatches = (title: string) => {
    const lower = title.toLowerCase();
    return query.trim().toLowerCase().split(/\s+/).filter(Boolean).every(term => lower.includes(term));
  };
  const matchedThreads = typed ? threads.filter(t => titleMatches(t.title)) : threads.slice(0, RECENT_THREADS);
  const matchedCommands = typed ? commands.filter(c => titleMatches(c.label)) : commands;
  // Only re-run the (possibly expensive) message search when its terms actually change, not on every render.
  const allMessages = useMemo(
    () => messageTerms.length ? searchMessages(messageTerms) : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [messageTerms.join("\u0000")],
  );
  const overflow = allMessages.length > MAX_MESSAGES;
  const messages = allMessages.slice(0, MAX_MESSAGES);

  const rows: Row[] = [
    ...matchedThreads.map((data): Row => ({ kind: "thread", data })),
    ...messages.map((data): Row => ({ kind: "message", data })),
    ...matchedCommands.map((data): Row => ({ kind: "command", data })),
  ];
  // The message search resolves after a debounce and inserts rows between the threads and
  // commands, so the selection is tracked by the row's own key instead of its position.
  const index = selectedKey ? Math.max(0, rows.findIndex(row => rowKey(row) === selectedKey)) : 0;

  function activate(row: Row | undefined) {
    if (!row) return;
    if (row.kind === "thread") onOpenThread(row.data.id);
    else if (row.kind === "message") onOpenThread(row.data.threadId, row.data.index);
    else row.data.run();
    onClose();
  }

  return <dialog className="search-dialog" ref={dialog} aria-label="搜索会话、消息和操作"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="search-dialog-input">
      <SearchIcon size={15} />
      <input aria-label="搜索" placeholder="搜索会话、消息、文件和命令" value={query}
        role="combobox" aria-expanded="true" aria-controls="search-dialog-results"
        aria-activedescendant={rows[index] ? "search-row-" + index : undefined}
        onChange={event => { setQuery(event.target.value); setSelectedKey(undefined); }}
        onKeyDown={event => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            if (!rows.length) return;
            event.preventDefault();
            const next = (index + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
            setSelectedKey(rowKey(rows[next]!));
          } else if (event.key === "Enter") {
            // Safari/WebKit can report an IME-confirming Enter with isComposing already false but keyCode 229.
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            event.preventDefault();
            activate(rows[index]);
          }
        }} />
    </div>
    <div role="listbox" id="search-dialog-results" className="search-dialog-results">
      {matchedThreads.length > 0 && <section>
        <h2>会话</h2>
        {matchedThreads.map((thread, i) => <button key={thread.id} type="button" role="option" id={"search-row-" + i}
          aria-selected={index === i} tabIndex={-1} onClick={() => activate(rows[i])}>
          <span>{thread.title}</span><small>{thread.group}</small>
        </button>)}
      </section>}
      {messages.length > 0 && <section>
        <h2>消息</h2>
        {messages.map((message, i) => { const rowIndex = matchedThreads.length + i; return (
          <button key={message.threadId + ":" + message.index} type="button" role="option" id={"search-row-" + rowIndex}
            aria-selected={index === rowIndex} tabIndex={-1} onClick={() => activate(rows[rowIndex])}>
            <span>{message.title}<small className="search-dialog-excerpt">{message.excerpt}</small></span>
          </button>
        ); })}
        {overflow && <p className="search-dialog-hint">结果较多，继续输入以缩小范围</p>}
      </section>}
      {matchedCommands.length > 0 && <section>
        <h2>操作</h2>
        {matchedCommands.map((command, i) => { const rowIndex = matchedThreads.length + messages.length + i; return (
          <button key={command.label} type="button" role="option" id={"search-row-" + rowIndex}
            aria-selected={index === rowIndex} tabIndex={-1} onClick={() => activate(rows[rowIndex])}>
            <span>{command.label}</span><small>{command.group}</small>
          </button>
        ); })}
      </section>}
      {!rows.length && <p className="search-dialog-empty">没有找到相关内容</p>}
    </div>
  </dialog>;
}
