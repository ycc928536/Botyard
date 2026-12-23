import { describe, expect, it } from "vitest";

import { chatImages, isPastedImage } from "./chatImages";
import { createUserMessage } from "./transcript";

const paste = (name: string | number) => `/h/.agentmatrix/attachments/paste-${name}.png`;
const prompt = (text: string, ...refs: string[]) => [...refs.map(ref => "请参考：" + ref), text].filter(Boolean).join("\n");
const row = (text: string, ...refs: string[]) => createUserMessage(prompt(text, ...refs));

it("recognises only images the app saved for pasting", () => {
  expect(isPastedImage(paste(1))).toBe(true);
  expect(isPastedImage("/h/.agentmatrix/attachments/paste-1.HEIC")).toBe(true);
  for (const other of ["/etc/passwd", "/tmp/paste-1.png", "/h/.agentmatrix/attachments/notes.png", "/h/.agentmatrix/attachments/paste-1.txt"]) {
    expect(isPastedImage(other), other).toBe(false);
  }
});

describe("chatImages", () => {
  it("moves this message's images out of the text and keeps other references", () => {
    const current = prompt("看看", paste(1), "/etc/passwd");
    expect(chatImages(current, [row("看看", paste(1), "/etc/passwd")])).toEqual({
      text: "请参考：/etc/passwd\n看看", images: [{ path: paste(1) }],
      note: "附图 1 张，按时间先后排列，最后 1 张来自本条消息",
    });
  });

  it("leaves a message without images exactly as written", () => {
    const current = "请参考：/etc/passwd\n\n看看  ";
    expect(chatImages(current, [row(current)])).toEqual({ text: current, images: [], note: "" });
  });

  it("carries earlier images along, newest first, four at most", () => {
    const transcript = [row("一", paste(1), paste(2)), row("二", paste(3)), row("三", paste(4), paste(5)), row("第二行是什么")];
    expect(chatImages("第二行是什么", transcript)).toEqual({
      text: "第二行是什么",
      images: [2, 3, 4, 5].map(n => ({ path: paste(n), optional: true })),
      note: "附图 4 张，按时间先后排列",
    });
    expect(chatImages(prompt("", paste(6)), [...transcript.slice(0, 3), row("", paste(6))]).images)
      .toEqual([{ path: paste(3), optional: true }, { path: paste(4), optional: true }, { path: paste(5), optional: true }, { path: paste(6) }]);
  });

  it("does not drop any of this message's own images", () => {
    const many = [1, 2, 3, 4, 5].map(paste);
    expect(chatImages(prompt("", ...many), [row("旧", paste(9)), row("", ...many)]).images).toEqual(many.map(path => ({ path })));
  });

  it("ignores images from before the context was cleared", () => {
    const old = row("旧", paste(1)), marker = row("标记");
    expect(chatImages("问", [old, marker, row("问")], marker.id).images).toEqual([]);
    expect(chatImages("问", [old, row("问")], "gone").images).toEqual([]);
  });
});
