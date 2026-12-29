import { useEffect, useState, type RefObject } from "react";
import "./quotePopover.css";

const MAX_QUOTE_CHARS = 600;

export function formatQuotedSelection(raw: string): string {
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  if (!normalized) return "";
  const clipped = normalized.length > MAX_QUOTE_CHARS
    ? normalized.slice(0, MAX_QUOTE_CHARS).trimEnd() + "…"
    : normalized;
  return clipped
    .split("\n")
    .map(line => (line.trim() ? `> ${line}` : ">"))
    .join("\n") + "\n\n";
}

function closestAssistantLine(node: Node | null): Element | null {
  if (!node) return null;
  const el = node instanceof Element ? node : node.parentElement;
  if (!el) return null;
  if (el.closest(".reply-actions, .snippet-controls, .error-actions, button")) return null;
  return el.closest(".agent-line:not(.user):not(.tool):not(.subtle):not(.error)");
}

type PopoverState = {
  text: string;
  top: number;
  left: number;
};

type QuoteSelectionPopoverProps = {
  containerRef: RefObject<HTMLElement | null>;
  disabled?: boolean;
  onQuote: (quotedMarkdown: string) => void;
};

export function QuoteSelectionPopover({ containerRef, disabled, onQuote }: QuoteSelectionPopoverProps) {
  const [popover, setPopover] = useState<PopoverState | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || disabled) {
      setPopover(null);
      return;
    }

    function readSelection() {
      const sel = window.getSelection?.();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        setPopover(null);
        return;
      }
      const text = sel.toString().trim();
      if (text.length < 2) {
        setPopover(null);
        return;
      }
      const anchorLine = closestAssistantLine(sel.anchorNode);
      const focusLine = closestAssistantLine(sel.focusNode);
      if (!anchorLine || !focusLine || !container?.contains(anchorLine) || !container.contains(focusLine)) {
        setPopover(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        setPopover(null);
        return;
      }
      const left = Math.min(Math.max(rect.left + rect.width / 2, 72), window.innerWidth - 72);
      const top = Math.max(rect.top - 10, 48);
      setPopover({ text, top, left });
    }

    function clearOnScroll() {
      setPopover(null);
    }

    function onPointerDown(event: Event) {
      if (event.target instanceof Element && event.target.closest(".quote-selection-popover")) return;
      setPopover(null);
    }

    function onKeyUp() {
      readSelection();
    }

    container.addEventListener("mouseup", readSelection);
    container.addEventListener("keyup", onKeyUp);
    container.addEventListener("scroll", clearOnScroll, { passive: true });
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      container.removeEventListener("mouseup", readSelection);
      container.removeEventListener("keyup", onKeyUp);
      container.removeEventListener("scroll", clearOnScroll);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [containerRef, disabled]);

  if (!popover) return null;

  return (
    <div
      className="quote-selection-popover"
      role="toolbar"
      aria-label="划词操作"
      style={{ top: `${popover.top}px`, left: `${popover.left}px` }}
    >
      <button
        type="button"
        className="quote-selection-btn"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          const formatted = formatQuotedSelection(popover.text);
          setPopover(null);
          window.getSelection?.()?.removeAllRanges();
          if (formatted) onQuote(formatted);
        }}
      >
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6.5 6.5H3.5V9.5H6V11.5C6 12.2 5.4 12.7 4.7 12.8M12.5 6.5H9.5V9.5H12V11.5C12 12.2 11.4 12.7 10.7 12.8" />
        </svg>
        引用提问
      </button>
    </div>
  );
}
