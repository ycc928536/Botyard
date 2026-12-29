import { useImperativeHandle, useRef, type Ref, useState } from "react";

export function ChatTitle({ title, ref, onRename }: {
  title: string; ref: Ref<() => void>; onRename: (title: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  function rename() {
    setDraft(title);
    dialog.current?.showModal();
    requestAnimationFrame(() => dialog.current?.querySelector("input")?.select());
  }
  useImperativeHandle(ref, () => rename, [title]);
  return <div className="chat-title">
    <button type="button" aria-label="重命名会话" title={title + " · 双击重命名"}
      onDoubleClick={rename} onClick={event => { if (event.detail === 0) rename(); }}>
      <strong>{title}</strong>
      <svg width="13" height="13" viewBox="0 0 16 16" stroke="currentColor" fill="none" aria-hidden="true">
        <path d="m3 10 8-8 3 3-8 8-4 1zM9 4l3 3" />
      </svg>
    </button>
    <dialog className="rename-chat" ref={dialog} aria-label="编辑会话名称">
      <form onSubmit={event => {
        event.preventDefault();
        if (!draft.trim()) return;
        onRename(draft.trim());
        dialog.current?.close();
      }}>
        <label>会话名称<input required maxLength={100} value={draft} onChange={event => setDraft(event.target.value)} /></label>
        <footer>
          <button type="button" onClick={() => dialog.current?.close()}>取消</button>
          <button type="submit" disabled={!draft.trim()}>保存名称</button>
        </footer>
      </form>
    </dialog>
  </div>;
}
