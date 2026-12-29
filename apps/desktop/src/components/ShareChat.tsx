import { useEffect, useRef, useState } from "react";
import type { TranscriptItem } from "../types/app";
import { chatMessages, formats, saveChat, type Format, type ChatMessages } from "../utils/chatExport";
import "./shareChat.css";

export function ShareChat({ messages, onDismiss }: { messages: TranscriptItem[]; onDismiss?: () => void }) {
  const [snapshot, setSnapshot] = useState<ChatMessages>();
  return <>
    <button type="button" className="share-chat-trigger" aria-label="分享聊天记录" title="分享聊天记录"
      disabled={!messages.length} onClick={() => setSnapshot(chatMessages(messages))}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 15V3m-4 4 4-4 4 4M5 11H3v10h18V11h-2" />
      </svg>
      分享聊天记录
    </button>
    {snapshot && <ShareDialog messages={snapshot} close={() => { setSnapshot(undefined); onDismiss?.(); }} />}
  </>;
}

function ShareDialog({ messages, close }: { messages: ChatMessages; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState(() => messages.map(() => true));
  const [format, setFormat] = useState<Format>("JSON");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const count = selected.filter(Boolean).length;
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  async function exportSelection() {
    setBusy(true);
    setError("");
    try {
      if (await saveChat(messages.filter((_, i) => selected[i]), format)) close();
    } catch (reason) {
      setError("导出失败，请重试。" + String(reason));
    } finally {
      setBusy(false);
    }
  }

  return <dialog className="share-chat" ref={dialog} aria-labelledby="share-title"
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}
    onKeyDown={event => event.stopPropagation()}>
    <header>
      <div><strong id="share-title">分享聊天记录</strong><div>已选 {count} 条消息 / 回复</div></div>
      <button type="button" aria-label="关闭分享" disabled={busy} onClick={close}>×</button>
    </header>
    <fieldset disabled={busy}>
      <label>导出格式
        <select value={format} onChange={event => setFormat(event.target.value as Format)}>
          {Object.keys(formats).map(name => <option key={name}>{name}</option>)}
        </select>
      </label>
      <details>
        <summary>选择消息（{count}/{messages.length}）</summary>
        <button type="button" onClick={() => setSelected(messages.map(() => count !== messages.length))}>
          {count === messages.length ? "取消全选" : "全选"}
        </button>
        <div className="share-list">
          {messages.map((message, i) => <label key={i}>
            <input type="checkbox" checked={selected[i]} onChange={() =>
              setSelected(current => current.map((value, j) => j === i ? !value : value))} />
            <span><b>{message.author}</b>　{message.text}</span>
          </label>)}
        </div>
      </details>
      <small>{messages.length ? "仅导出消息正文和发言人，请检查是否含有敏感信息。" : "当前没有可分享的消息。"}</small>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <footer>
      <button type="button" disabled={busy} onClick={close}>取消</button>
      <button type="button" disabled={busy || !count} onClick={exportSelection}>{busy ? "正在导出…" : "导出"}</button>
    </footer>
  </dialog>;
}
