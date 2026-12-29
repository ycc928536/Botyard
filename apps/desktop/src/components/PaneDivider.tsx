import { useLayoutEffect, useRef } from "react";
import "./paneDivider.css";

/** Apply the size on the pane itself so dragging never rerenders the transcript. */
export function PaneDivider({ side }: { side: "left" | "right" }) {
  const handle = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; width: number } | null>(null);
  const left = side === "left";
  const key = "botyard.pane." + side;
  const min = left ? 220 : 300;
  const max = left ? 300 : 820;

  function resize(width: number | null) {
    const pane = handle.current?.parentElement;
    if (!pane) return;
    const limit = left ? max : Math.min(max, (pane.parentElement?.clientWidth ?? window.innerWidth) - 408);
    const next = width === null ? "" : Math.round(Math.max(min, Math.min(limit, width))) + "px";
    pane.style.setProperty("--pane-width", next);
    handle.current?.setAttribute("aria-valuenow", String(pane.offsetWidth));
  }
  function remember() {
    const width = handle.current?.parentElement?.style.getPropertyValue("--pane-width");
    try {
      if (width) localStorage.setItem(key, width);
      else localStorage.removeItem(key);
    } catch { /* Resizing also works with storage disabled. */ }
  }
  useLayoutEffect(() => {
    const pane = handle.current!.parentElement!;
    try {
      const saved = parseInt(localStorage.getItem(key) ?? "", 10);
      if (saved >= min && saved <= max) pane.style.setProperty("--pane-width", saved + "px");
    } catch { /* Default to the responsive width. */ }
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (pane.offsetWidth) handle.current?.setAttribute("aria-valuenow", String(pane.offsetWidth));
    });
    observer.observe(pane);
    return () => observer.disconnect();
  }, [key, min, max]);

  return <div ref={handle} className={`pane-divider ${side}`} role="separator" tabIndex={0}
    aria-label={left ? "调整会话侧栏宽度" : "调整工具栏宽度"} aria-orientation="vertical"
    aria-valuemin={min} aria-valuemax={max} title="拖动或用方向键调整宽度，双击恢复默认"
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { x: event.clientX, width: event.currentTarget.parentElement!.offsetWidth };
    }}
    onPointerMove={event => {
      if (drag.current) resize(drag.current.width + (event.clientX - drag.current.x) * (left ? 1 : -1));
    }}
    onLostPointerCapture={() => { drag.current = null; remember(); }}
    onDoubleClick={() => { resize(null); remember(); }}
    onKeyDown={event => {
      if (event.key === "Home") resize(null);
      else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        resize(event.currentTarget.parentElement!.offsetWidth + ((event.key === "ArrowRight") === left ? 16 : -16));
      } else return;
      event.preventDefault();
      remember();
    }} />;
}

