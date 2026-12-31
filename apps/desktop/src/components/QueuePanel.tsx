import { useState } from "react";
import { createUserMessage, displayTextFromPrompt, promptWithContext } from "../utils/transcript";
import { ArrowUpIcon, XIcon } from "./Icons";

export type QueuedPrompt = { prompt: string; dueAt?:number; cwd?: string };

type QueuePanelProps = {
  items: QueuedPrompt[];
  onChange: (edit: (items: QueuedPrompt[]) => QueuedPrompt[]) => void;
  /** Hands one message to the running turn; absent while nothing can receive it. */
  onSendNow?: (item: QueuedPrompt) => void;
  canSendNow?: (item: QueuedPrompt) => boolean;
  /** Present while the queue is paused. */
  onResume?: () => void;
  /** The queue was written for another project folder. */
  blocked?: boolean;
};

/** Messages waiting for the current turn to finish. */
export function QueuePanel({ items, onChange, onSendNow, canSendNow, onResume, blocked }: QueuePanelProps) {
  // Tracks the message itself: the queue can advance while it is being edited.
  const [drag,setDrag]=useState<QueuedPrompt>();
  const [editing, setEditing] = useState<{ item: QueuedPrompt; text: string; refs: string[] }>();

  function save() {
    if (!editing) return;
    const text = editing.text.trim();
    if (text) onChange(current => current.map(item => item === editing.item ? { ...item, prompt: promptWithContext(text, editing.refs) } : item));
    setEditing(undefined);
  }

  function moveUp(item: QueuedPrompt) {
    onChange(current => {
      const from = current.indexOf(item);
      if (from < 1) return current;
      const next = current.slice();
      next.splice(from - 1, 0, ...next.splice(from, 1));
      return next;
    });
  }

  return (
    <div className="wb-queue-list" role="group" aria-label="待发送的消息">
      {items.map((item, index) => editing?.item === item ? (
        <div className="wb-queue" key={index}>
          <input
            className="wb-queue-input"
            aria-label="编辑待发送消息"
            autoFocus
            value={editing.text}
            onChange={event => setEditing({ ...editing, text: event.target.value })}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); save(); }
              else if (event.key === "Escape") { event.preventDefault(); setEditing(undefined); }
            }}
          />
          <button type="button" onClick={save}>保存</button>
          <button type="button" onClick={() => setEditing(undefined)}>取消</button>
        </div>
      ) : (
        <div className="wb-queue" key={index} draggable onDragStart={()=>setDrag(item)} onDragEnd={()=>setDrag(undefined)}
          onDragOver={e=>{if(drag)e.preventDefault()}} onDrop={e=>{
            if(!drag)return;e.preventDefault();e.stopPropagation();
            onChange(old=>{
              const a=old.indexOf(drag),b=old.indexOf(item);
              if(a<0||b<0)return old;
              const next=[...old];next.splice(a,1);next.splice(b,0,drag);return next;
            });setDrag(undefined)
          }}>
          <span title={item.prompt}>{item.dueAt?new Date(item.dueAt).toLocaleString():"待发送 "+(index+1)} · {displayTextFromPrompt(item.prompt)}</span>
          {onSendNow && (canSendNow?.(item) ?? true) && <button type="button" onClick={() => onSendNow(item)}>立即发送</button>}
          {index > 0 && (
            <button type="button" className="wb-queue-icon" aria-label="上移" title="上移" onClick={() => moveUp(item)}><ArrowUpIcon size={14} /></button>
          )}
          <button type="button" className="wb-queue-icon" aria-label="编辑" title="编辑" onClick={() => {
            const message = createUserMessage(item.prompt);
            setEditing({ item, text: message.text, refs: message.contextReferences ?? [] });
          }}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden="true"><path d="m3 10 8-8 3 3-8 8-4 1zM9 4l3 3" /></svg>
          </button>
          <button type="button" className="wb-queue-icon" aria-label="移除" title="移除" onClick={() => onChange(current => current.filter(other => other !== item))}><XIcon size={14} /></button>
        </div>
      ))}
      {onResume && (
        <button type="button" className="wb-queue-resume" disabled={blocked} onClick={onResume}>
          {blocked ? "请恢复原项目后继续" : "继续队列"}
        </button>
      )}
    </div>
  );
}
