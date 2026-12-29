import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import "./rowMenu.css";

export type RowAction = { label: string; run: () => void; danger?: boolean; disabled?: boolean; hint?: string };

/** Wraps a row: right-click, Shift+F10 and a hover/focus-revealed ⋯ button all open the same menu. */
export function RowMenu({ label, actions, children, className }: { label: string; actions: RowAction[]; children: ReactNode; className?: string }) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [focusIndex, setFocusIndex] = useState(0);
  const rowRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const open = pos !== null;
  const enabledIndexes = actions.flatMap((action, index) => action.disabled ? [] : [index]);

  function openAt(x: number, y: number) {
    setPos({ x, y });
    setFocusIndex(enabledIndexes[0] ?? 0);
  }
  function close() {
    setPos(null);
    rowRef.current?.focus();
  }
  function pick(action: RowAction) {
    if (action.disabled) return;
    close();
    action.run();
  }

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLButtonElement>(`[data-index="${focusIndex}"]`)?.focus();
  }, [open, focusIndex]);

  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      const target = event.target as Node;
      // The trigger's own click toggles the menu; let that happen instead of racing
      // this pointerdown's close against the click that follows it.
      if (moreRef.current?.contains(target)) return;
      if (!menuRef.current?.contains(target)) close();
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  // Keep the menu on screen: clamp its position to the actual rendered size once it's known.
  useLayoutEffect(() => {
    if (!open || !pos || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const maxX = Math.max(4, window.innerWidth - rect.width - 4);
    const maxY = Math.max(4, window.innerHeight - rect.height - 4);
    const x = Math.min(pos.x, maxX);
    const y = Math.min(pos.y, maxY);
    if (x !== pos.x || y !== pos.y) setPos({ x, y });
  }, [open, pos]);

  function onRowKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "F10" && event.shiftKey) {
      event.preventDefault();
      const rect = rowRef.current!.getBoundingClientRect();
      openAt(rect.left + 12, rect.bottom);
    }
  }
  function onContextMenu(event: MouseEvent<HTMLDivElement>) {
    event.preventDefault();
    openAt(event.clientX, event.clientY);
  }
  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") { event.preventDefault(); close(); return; }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    if (!enabledIndexes.length) return;
    const direction = event.key === "ArrowDown" ? 1 : -1;
    const at = enabledIndexes.indexOf(focusIndex);
    const nextAt = (at + direction + enabledIndexes.length) % enabledIndexes.length;
    setFocusIndex(enabledIndexes[nextAt]!);
  }

  return <div ref={rowRef} className={className ? `row-menu ${className}` : "row-menu"} tabIndex={-1} onContextMenu={onContextMenu} onKeyDown={onRowKeyDown}>
    {children}
    <button ref={moreRef} type="button" className="row-menu-more" aria-haspopup="menu" aria-expanded={open}
      aria-label={label + " 操作"} onClick={() => {
        if (open) { close(); return; }
        const rect = moreRef.current!.getBoundingClientRect();
        openAt(rect.left, rect.bottom + 4);
      }}>⋯</button>
    {open && <div ref={menuRef} role="menu" aria-label={label} className="row-menu-popup" style={{ left: pos.x, top: pos.y }} onKeyDown={onMenuKeyDown}>
      {actions.map((action, index) => <button key={action.label} type="button" role="menuitem" data-index={index}
        disabled={action.disabled} tabIndex={-1} className={action.danger ? "danger" : undefined} onClick={() => pick(action)}>
        {action.label}{action.hint && <small>{action.hint}</small>}
      </button>)}
    </div>}
  </div>;
}
