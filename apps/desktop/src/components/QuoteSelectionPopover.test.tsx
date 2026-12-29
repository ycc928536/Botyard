import { fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuoteSelectionPopover, formatQuotedSelection } from "./QuoteSelectionPopover";

afterEach(() => {
  vi.restoreAllMocks();
});

function Harness({ onQuote }: { onQuote: (quoted: string) => void }) {
  const ref = useRef<HTMLElement | null>(null);
  return (
    <div>
      <section className="conversation" ref={ref}>
        <div className="agent-line user">用户问题</div>
        <div className="agent-line">
          <div className="markdown-message">
            <p>这是 AI 回复的关键结论</p>
          </div>
        </div>
      </section>
      <QuoteSelectionPopover containerRef={ref} onQuote={onQuote} />
    </div>
  );
}

describe("QuoteSelectionPopover", () => {
  it("formats multiline text as a clean Markdown blockquote", () => {
    expect(formatQuotedSelection("第一行\n第二行")).toBe("> 第一行\n> 第二行\n\n");
    expect(formatQuotedSelection("   ")).toBe("");
  });

  it("shows a 引用提问 pill when selecting text inside an assistant reply and emits a blockquote", () => {
    const onQuote = vi.fn();
    render(<Harness onQuote={onQuote} />);
    const replyNode = screen.getByText("这是 AI 回复的关键结论").firstChild!;
    const removeAllRanges = vi.fn();
    vi.spyOn(window, "getSelection").mockReturnValue({
      isCollapsed: false,
      rangeCount: 1,
      anchorNode: replyNode,
      focusNode: replyNode,
      toString: () => "AI 回复的关键结论",
      getRangeAt: () => ({ getBoundingClientRect: () => ({ left: 200, top: 180, width: 140, height: 20 }) }),
      removeAllRanges
    } as unknown as Selection);

    fireEvent.mouseUp(screen.getByText("这是 AI 回复的关键结论"));
    const btn = screen.getByRole("button", { name: "引用提问" });
    expect(btn).toBeVisible();
    fireEvent.click(btn);
    expect(onQuote).toHaveBeenCalledWith("> AI 回复的关键结论\n\n");
    expect(removeAllRanges).toHaveBeenCalled();
  });

  it("ignores selections inside user bubbles", () => {
    const onQuote = vi.fn();
    render(<Harness onQuote={onQuote} />);
    const userNode = screen.getByText("用户问题").firstChild!;
    vi.spyOn(window, "getSelection").mockReturnValue({
      isCollapsed: false,
      rangeCount: 1,
      anchorNode: userNode,
      focusNode: userNode,
      toString: () => "用户问题",
      getRangeAt: () => ({ getBoundingClientRect: () => ({ left: 200, top: 180, width: 80, height: 20 }) }),
      removeAllRanges: vi.fn()
    } as unknown as Selection);

    fireEvent.mouseUp(screen.getByText("用户问题"));
    expect(screen.queryByRole("button", { name: "引用提问" })).toBeNull();
  });
});
