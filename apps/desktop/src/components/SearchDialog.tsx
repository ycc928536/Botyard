import { useEffect, useMemo, useRef, useState } from "react";
import { SearchIcon, ChatBubbleIcon, ClockIcon, SessionsIcon, XIcon, GearIcon, FolderIcon, TasksIcon, SparkleIcon, BookIcon, PlusIcon, ActivityIcon } from "./Icons";
import "./searchDialog.css";

export type SearchCommand = { label: string; group: string; run: () => void };
type ThreadResult = { updatedAt?: number; id: string; title: string; group: string };
type MessageResult = { threadId: string; index: number; title: string; excerpt: string };
type Row =
  | { kind: "thread"; data: ThreadResult }
  | { kind: "message"; data: MessageResult }
  | { kind: "command"; data: SearchCommand };

function Highlight({text, query}: {text:string; query:string}) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return <>{text}</>;
  const lower = text.toLowerCase();
  const parts = [];
  let start = 0;
  for (let i = 0; i < text.length;) {
    const hit = terms.find(t => lower.startsWith(t, i));
    if (!hit) { i++; continue; }
    parts.push(text.slice(start, i), <mark key={i}>{text.slice(i, i + hit.length)}</mark>);
    start = i += hit.length;
  }
  return <>{parts}{text.slice(start)}</>;
}

function rowKey(row: Row): string {
  return row.kind === "thread" ? "thread:" + row.data.id
    : row.kind === "message" ? "message:" + row.data.threadId + ":" + row.data.index
    : "command:" + row.data.label;
}

const RECENT_THREADS = 5;
const filters = ["全部", "会话", "消息", "操作"] as const;
function commandIcon(label:string) {
  const Icon = /设置|外观/.test(label) ? GearIcon : /新建/.test(label) ? PlusIcon :
    /搜索/.test(label) ? SearchIcon : /任务|定时/.test(label) ? TasksIcon :
    /项目|文件/.test(label) ? FolderIcon : /书签|记忆/.test(label) ? BookIcon :
    /研究|用量|预算/.test(label) ? ActivityIcon : /窗口|对话/.test(label) ? SessionsIcon : SparkleIcon;
  return <Icon size={16} aria-hidden="true"/>;
}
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
  const [scope,setScope]=useState<typeof filters[number]>("全部");
  const input=useRef<HTMLInputElement>(null);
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
  const matchedThreads = scope==="操作"||scope==="消息"?[]:typed||scope==="会话" ? threads.filter(t => titleMatches(t.title + " " + t.group)) : [...threads].sort((a,b)=>(b.updatedAt??0)-(a.updatedAt??0)).slice(0, RECENT_THREADS);
  const matchedCommands = scope==="会话"||scope==="消息"?[]:typed ? commands.filter(c => titleMatches(c.label)) : commands;
  // Only re-run the (possibly expensive) message search when its terms actually change, not on every render.
  const allMessages = useMemo(
    () => (scope==="全部"||scope==="消息") && messageTerms.length ? searchMessages(messageTerms) : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scope,messageTerms.join("\u0000")],
  );
  const overflow = allMessages.length > MAX_MESSAGES;
  const pending=typed && query.trim().toLowerCase().split(/\s+/).join(" ")!==messageTerms.join(" ");
  const messages = typed&&!pending ? allMessages.slice(0, MAX_MESSAGES):[];

  const rows: Row[] = [
    ...matchedThreads.map((data): Row => ({ kind: "thread", data })),
    ...messages.map((data): Row => ({ kind: "message", data })),
    ...matchedCommands.map((data): Row => ({ kind: "command", data })),
  ];
  // The message search resolves after a debounce and inserts rows between the threads and
  // commands, so the selection is tracked by the row's own key instead of its position.
  const index = selectedKey ? Math.max(0, rows.findIndex(row => rowKey(row) === selectedKey)) : 0;

  useEffect(()=>{
    const list=dialog.current?.querySelector(".search-dialog-results");
    if(!list)return;
    if(!selectedKey)list.scrollTop=0;
    else list.querySelector('[aria-selected="true"]')?.scrollIntoView?.({block:"nearest"});
  },[index,selectedKey,query,scope,messages.length]);

  function activate(row: Row | undefined) {
    if (!row) return;
    if (row.kind === "thread") onOpenThread(row.data.id);
    else if (row.kind === "message") onOpenThread(row.data.threadId, row.data.index);
    else row.data.run();
    onClose();
  }

  return <dialog className="search-dialog" ref={dialog} aria-label="搜索会话、消息和操作"
    onClick={event=>{
      if(event.target!==dialog.current)return;
      const rect=dialog.current.getBoundingClientRect();
      if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)onClose();
    }}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="search-dialog-input">
      <SearchIcon size={19} aria-hidden="true"/>
      <input ref={input} autoComplete="off" spellCheck={false} aria-label="搜索" placeholder="搜索会话、消息、文件和命令" value={query}
        role="combobox" aria-expanded="true" aria-controls="search-dialog-results"
        aria-activedescendant={rows[index] ? "search-row-" + index : undefined}
        onChange={event => { setQuery(event.target.value); setSelectedKey(undefined); }}
        onKeyDown={event => {
          if(event.nativeEvent.isComposing||event.nativeEvent.keyCode===229)return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            if (!rows.length) return;
            event.preventDefault();
            const next = (index + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
            setSelectedKey(rowKey(rows[next]!));
          } else if (event.key === "Enter") {
            event.preventDefault();
            activate(rows[index]);
          }
        }} />
      {query&&<button type="button" aria-label="清空搜索" onClick={()=>{setQuery("");setSelectedKey(undefined);input.current?.focus()}}><XIcon size={15}/></button>}
      <button type="button" onClick={onClose} aria-label="关闭搜索"><kbd>Esc</kbd></button>
    </div>
    <div className="palette-filters" role="group" aria-label="搜索范围">
      {filters.map(f=><button key={f} type="button" aria-pressed={scope===f} onClick={()=>{
        setScope(f);setSelectedKey(undefined);input.current?.focus();
      }}>{f}</button>)}
    </div>
    <div role="listbox" id="search-dialog-results" className="search-dialog-results">
      {matchedThreads.length > 0 && <section>
        <h2 aria-label="会话">{!typed&&scope==="全部"?"最近会话":"会话"}</h2>
        {matchedThreads.map((thread, i) => <button key={thread.id} type="button" role="option" id={"search-row-" + i}
          aria-selected={index === i} tabIndex={-1} onClick={() => activate(rows[i])}>
          {typed?<ChatBubbleIcon size={16} aria-hidden="true"/>:<ClockIcon size={16} aria-hidden="true"/>}
          <span title={thread.title}><Highlight text={thread.title} query={query}/></span><small><Highlight text={thread.group} query={query}/></small>
        </button>)}
      </section>}
      {messages.length > 0 && <section>
        <h2>消息</h2>
        {messages.map((message, i) => { const rowIndex = matchedThreads.length + i; return (
          <button key={message.threadId + ":" + message.index} type="button" role="option" id={"search-row-" + rowIndex}
            aria-selected={index === rowIndex} tabIndex={-1} onClick={() => activate(rows[rowIndex])}>
            <ChatBubbleIcon size={16} aria-hidden="true"/><span>{message.title}<small className="search-dialog-excerpt"><Highlight text={message.excerpt} query={query}/></small></span>
          </button>
        ); })}
        {overflow && <p className="search-dialog-hint">结果较多，继续输入以缩小范围</p>}
      </section>}
      {matchedCommands.length > 0 && <section>
        <h2>操作</h2>
        {matchedCommands.map((command, i) => { const rowIndex = matchedThreads.length + messages.length + i; return (
          <button key={command.label} type="button" role="option" id={"search-row-" + rowIndex}
            aria-selected={index === rowIndex} tabIndex={-1} onClick={() => activate(rows[rowIndex])}>
            {commandIcon(command.label)}<span><Highlight text={command.label} query={query}/></span><small>{command.group}</small>
          </button>
        ); })}
      </section>}
      {!rows.length && <p className="search-dialog-empty">{scope==="消息"&&!typed?"输入关键词搜索消息":pending&&scope!=="操作"&&scope!=="会话"?"正在搜索…":"没有找到相关内容"}</p>}
    </div>
    <footer className="palette-help"><span><kbd>↑</kbd><kbd>↓</kbd> 选择</span><span><kbd>↵</kbd> {rows[index]?.kind==="command"?"执行":"打开"}</span></footer>
  </dialog>;
}
