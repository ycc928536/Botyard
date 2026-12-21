import { useEffect, useRef, useState } from "react";
import { SearchIcon } from "./Icons";

import { matchesShortcut, shortcutLabel, useShortcutKeys } from "./settings/ShortcutSettings";

type Command = { search?: (terms: string[]) => { excerpt: string; jump: () => void } | undefined; label: string; group: string; run: () => void };

export function CommandPalette({ commands }: { commands: Command[] }) {
  const { palette } = useShortcutKeys();
  const dialog = useRef<HTMLDialogElement>(null);
  const [visible, setVisible] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const terms = query.trim().toLowerCase().split(/\s+/);
  const results = visible ? commands.flatMap(item => {
    const label = (item.group + " " + item.label).toLowerCase();
    if (terms.every(term => label.includes(term))) return [{ ...item, excerpt: "" }];
    const match = item.search?.(terms);
    return match ? [{ ...item, excerpt: match.excerpt, run: match.jump }] : [];
  }) : [];
  function open() {
    setVisible(true);
    setQuery("");
    setIndex(0);
    dialog.current?.showModal();
    dialog.current?.querySelector("input")?.focus();
  }
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (!matchesShortcut(event, palette)) return;
      event.preventDefault();
      open();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [palette]);
  useEffect(() => {
    dialog.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [index, query]);
  function choose(item: Command) {
    dialog.current?.close();
    item.run();
  }
  return <>
    <button type="button" className="palette-trigger" aria-label="命令面板" title={`命令面板 (${shortcutLabel(palette)})`} onClick={open}>
      <SearchIcon size={15} /><kbd>{shortcutLabel(palette)}</kbd>
    </button>
    <dialog onClose={() => setVisible(false)} className="command-palette" ref={dialog} aria-label="工作台命令"
      onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
      <div>
        <input aria-label="搜索操作和会话" placeholder="搜索对话内容、项目或操作…" value={query}
          role="combobox" aria-expanded="true" aria-controls="command-list"
          aria-activedescendant={results[index] ? "command-" + index : undefined}
          onChange={event => { setQuery(event.target.value); setIndex(0); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || !results.length) return;
            if (event.key === "Enter" && results[index]) {
              event.preventDefault();
              choose(results[index]);
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setIndex((index + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
            }
          }} />
        <div role="listbox" id="command-list">
          {visible && results.map((item, i) => <button type="button" role="option" tabIndex={-1}
            id={"command-" + i} key={i} aria-selected={index === i} onClick={() => choose(item)}>
            <span>{item.label}{item.excerpt && <em>{item.excerpt}</em>}</span><small>{item.group}</small>
          </button>)}
          {!results.length && <p>没有匹配的操作或会话</p>}
        </div>
        <footer>↑ ↓ 选择　 ↵ 执行　 Esc 关闭</footer>
      </div>
    </dialog>
  </>;
}
