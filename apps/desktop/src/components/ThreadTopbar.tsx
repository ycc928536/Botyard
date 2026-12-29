import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChatTitle } from "./ChatTitle";
import { PlusIcon } from "./Icons";
import { ShareChat } from "./ShareChat";
import type { TranscriptItem } from "../types/app";
import { getStatusLabel } from "../utils/misc";

function ThreadOptions({ children, messages }: { children: (dismiss: () => void) => ReactNode; messages: TranscriptItem[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    const container = root.current;
    function closeDialog(event: Event) {
      // StrictMode may immediately reopen a dialog before the queued close event fires.
      if (event.target instanceof HTMLDialogElement && !event.target.open) dismiss();
    }
    container?.addEventListener("close", closeDialog, true);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      container?.removeEventListener("close", closeDialog, true);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);

  function dismiss() {
    setOpen(false);
    trigger.current?.focus();
  }

  return <div className="thread-options" ref={root} onKeyDown={event => {
    if (open && event.key === "Escape" && !(event.target as Element).closest("dialog")) {
      if (root.current?.querySelector(".activity-popover")) return;
      event.stopPropagation();
      dismiss();
    }
  }}>
    <button className="thread-more" type="button" ref={trigger} aria-label="更多会话操作"
      title="更多会话操作" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <svg width="18" height="18" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
        <circle cx="4" cy="10" r="1.35" /><circle cx="10" cy="10" r="1.35" /><circle cx="16" cy="10" r="1.35" />
      </svg>
    </button>
    <div className="thread-options-list" role="group" aria-label="会话操作" hidden={!open}>
      {children(dismiss)}
      <ShareChat messages={messages} onDismiss={dismiss} />
    </div>
  </div>;
}

type ThreadTopbarProps = {
  messages: TranscriptItem[];
  binding?: ReactNode;
  onDirectory?: (action: "terminal" | "editor" | "finder") => void;
  panel?: ReactNode;
  splitOpen?: boolean;
  onToggleSplit?: () => void;
  status?: "idle" | "queued" | "running" | "complete" | "error" | "cancelled";
  activity?: React.ReactNode;
  controls?: React.ReactNode;
  leading?: React.ReactNode;
  titleSuffix?: React.ReactNode;
  onRename?: (title: string) => void;
  onNewSession?: () => void;
  title: string;
  workingDirectory?: string;
};

export function ThreadTopbar({
  messages, binding, onDirectory, panel,
  splitOpen = false,
  onToggleSplit,
  status = "idle",
  activity, controls,
  leading,
  titleSuffix,
  onRename,
  onNewSession,
  title,
  workingDirectory
}: ThreadTopbarProps) {
  const rename = useRef<() => void>(null);
  return (
    <header title={workingDirectory} className="thread-topbar" data-status={status} data-tauri-drag-region="">
      <div className="title-cluster" data-tauri-drag-region="">
        {controls}
        <div className="title-breadcrumb" data-tauri-drag-region="">
          {leading}
          {onRename ? <ChatTitle ref={rename} title={title} onRename={onRename} /> : <strong>{title}</strong>}
          {titleSuffix}
          {onNewSession && (
            <button type="button" className="topbar-new-session" aria-label="快速新建会话" title="新建会话" onClick={onNewSession}>
              <PlusIcon size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      <div className="thread-topbar-right" data-tauri-drag-region="">
        {activity ?? (status !== "idle" && <dl className="run-summary" aria-label="运行摘要">
          <div><dt>状态</dt><dd>{getStatusLabel(status)}</dd></div>
        </dl>)}
        <ThreadOptions messages={messages}>{dismiss => <>
          {onRename && <button type="button" onClick={() => { dismiss(); rename.current?.(); }}>重命名</button>}
          {onToggleSplit && <button type="button" onClick={() => { dismiss(); onToggleSplit(); }}>{splitOpen ? "关闭分屏" : "分屏对比"}</button>}
          {binding}
          {onDirectory && <>
            <button type="button" onClick={() => { dismiss(); onDirectory("editor"); }}>在编辑器中打开</button>
            <button type="button" onClick={() => { dismiss(); onDirectory("terminal"); }}>在终端中打开目录</button>
            <button type="button" onClick={() => { dismiss(); onDirectory("finder"); }}>打开所在文件夹</button>
          </>}
        </>}</ThreadOptions>
        {panel}
      </div>
    </header>
  );
}
