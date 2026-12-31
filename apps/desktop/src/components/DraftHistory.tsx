import { useEffect, useRef, useState } from "react";

export function useDraftHistory(thread: string, draft: string) {
  const history = useRef(new Map<string,string[]>());
  const [opened, setOpened] = useState<string>();
  function remember() {
    if (!draft.trim()) return;
    const items = history.current.get(thread) ?? [];
    history.current.delete(thread);
    history.current.set(thread, [draft,...items.filter(item => item !== draft)].slice(0,10));
    if (history.current.size > 30) history.current.delete(history.current.keys().next().value!);
  }
  useEffect(() => {
    const timer = window.setTimeout(remember, 1500);
    return () => window.clearTimeout(timer);
  }, [thread,draft]);
  useEffect(() => setOpened(undefined), [thread]);
  return {open: () => { remember(); setOpened(thread); }, close: () => setOpened(undefined),
    items: opened === thread ? (history.current.get(thread) ?? []).filter(item => item !== draft) : undefined};
}

export function DraftHistory({items, close, restore}: {
  items: string[]; close: () => void; restore: (text:string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="agency-dialog" aria-label="草稿历史" onCancel={close} onKeyDown={e => e.stopPropagation()}>
    <header><strong>草稿历史</strong><button type="button" onClick={close}>关闭</button></header>
    <p>选择后替换输入框内容，当前草稿会暂存到本次运行结束。</p>
    {!items.length && <small>暂无历史草稿或最近提问</small>}
    {items.map((text,i) => <section key={i}><button className="draft-choice" type="button"
      onClick={() => {restore(text); close();}}>{text}</button></section>)}
  </dialog>;
}
