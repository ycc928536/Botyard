import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConversationOutline, buildConversationOutline } from "./ConversationOutline";
import type { TranscriptItem } from "../types/app";

const sampleMessages: TranscriptItem[] = [
  { id: "u1", tone: "user", text: "梳理项目结构并检查配置" },
  { id: "t1", tone: "tool", text: "", tool: { id: "c1", name: "Edit", status: "done", plus: 14, minus: 2 } },
  { id: "a1", text: "已梳理完成" },
  { id: "u2", tone: "user", text: "跑一下测试看看哪里失败" },
  { id: "e1", tone: "error", text: "HTTP 503" }
];

describe("ConversationOutline", () => {
  it("extracts per-turn diff totals and error status", () => {
    const entries = buildConversationOutline(sampleMessages);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ index: 0, turn: 1, tools: 1, plus: 14, minus: 2, hasError: false });
    expect(entries[1]).toMatchObject({ index: 3, turn: 2, hasError: true });
  });

  it("stays hidden for single-turn conversations and jumps to selected turns when opened", () => {
    const onJump = vi.fn();
    const { rerender, container } = render(
      <ConversationOutline messages={sampleMessages.slice(0, 3)} onJump={onJump} />
    );
    expect(container).toBeEmptyDOMElement();

    rerender(<ConversationOutline messages={sampleMessages} onJump={onJump} />);
    const trigger = screen.getByRole("button", { name: "提问大纲" });
    fireEvent.click(trigger);
    expect(screen.getByText("+14")).toBeVisible();
    expect(screen.getByText("失败")).toBeVisible();
    fireEvent.click(screen.getByText("跑一下测试看看哪里失败"));
    expect(onJump).toHaveBeenCalledWith(3);
  });
});
