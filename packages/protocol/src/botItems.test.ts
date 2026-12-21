import { describe, expect, it } from "vitest";

import { addItem, cancelItem, doneItem, needsYou, parseItems, serializeItems, setItem } from "./botItems.js";

const now = "2026-12-18T00:00:00.000Z";

describe("bot items", () => {
  it("walks the status machine", () => {
    let items = addItem([], { title: "写周报", doneMeans: "发出周报" }, now, "i1");
    expect(items[0]?.status).toBe("active");
    items = setItem(items, "i1", { status: "needs_you", ask: "发给谁？", options: ["团队", "老板"] }, now);
    expect(needsYou(items)).toHaveLength(1);
    items = setItem(items, "i1", { status: "active" }, now);
    expect(items[0]).not.toHaveProperty("ask");
    items = doneItem(items, "i1", now);
    expect(items[0]?.status).toBe("done");
    expect(() => cancelItem(items, "i1", now)).toThrow(/已结束/);
  });

  it("validates input", () => {
    const items = addItem([], { title: "x", doneMeans: "" }, now, "i1");
    expect(() => addItem([], { title: " ", doneMeans: "" }, now, "i2")).toThrow();
    expect(() => setItem(items, "i1", { status: "needs_you" }, now)).toThrow(/问用户/);
    expect(() => setItem(items, "i1", { status: "needs_you", ask: "?", options: ["1", "2", "3", "4", "5"] }, now)).toThrow(/最多/);
    expect(() => setItem(items, "nope", { status: "done" }, now)).toThrow(/找不到/);
  });

  it("round-trips and tolerates garbage", () => {
    const items = addItem([], { title: "x", doneMeans: "y" }, now, "i1");
    expect(parseItems(serializeItems(items))).toEqual(items);
    expect(parseItems("{")).toEqual([]);
    expect(parseItems(JSON.stringify([{ id: 1 }, items[0]]))).toEqual(items);
  });
});

it("round trips optional completion results and reads legacy items", () => {
  const items = addItem([], { title: "任务", doneMeans: "" }, now, "1");
  for (const result of [undefined, "  "]) {
    expect(parseItems(serializeItems(doneItem(items, "1", now, result)))[0]).not.toHaveProperty("result");
  }
  expect(parseItems(serializeItems(doneItem(items, "1", now, " 成果 ")))[0]?.result).toBe("成果");
  expect(() => doneItem(items, "1", now, "字".repeat(501))).toThrow(/500/);
});
