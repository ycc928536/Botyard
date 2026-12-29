import { describe, expect, it } from "vitest";
import { predictFollowUps } from "./followUpSuggestions";

describe("predictFollowUps", () => {
  it("predicts root-cause and alternative prompts after an error", () => {
    const items = predictFollowUps({
      messages: [
        { id: "u1", tone: "user", text: "修一下打包" },
        { id: "e1", tone: "error", text: "HTTP 500" }
      ],
      changedFiles: [],
      status: "error",
      hasCwd: true
    });
    expect(items.map(i => i.label)).toEqual(["定位根因并修复", "换更稳妥的思路"]);
  });

  it("predicts test verification and diff review after file edits", () => {
    const items = predictFollowUps({
      messages: [
        { id: "u1", tone: "user", text: "改一下导航栏" },
        { id: "a1", text: "已完成样式修改。" }
      ],
      changedFiles: [{ path: "src/App.tsx", plus: 10, minus: 2 }],
      status: "complete",
      hasCwd: true
    });
    expect(items.some(i => i.label === "运行测试验证")).toBe(true);
    expect(items.some(i => i.label === "审查改动边界")).toBe(true);
  });

  it("predicts direct implementation after a plan or recommendation", () => {
    const items = predictFollowUps({
      messages: [
        { id: "u1", tone: "user", text: "还有什么可以优化的" },
        { id: "a1", text: "推荐先做以下方案：\n1. 补全大纲\n2. 增加终端\n你想先做哪几项？" }
      ],
      changedFiles: [],
      status: "complete",
      hasCwd: true
    });
    expect(items[0]?.label).toBe("按推荐方案直接做");
  });

  it("returns empty while running or before the first user turn", () => {
    expect(predictFollowUps({ messages: [], changedFiles: [], status: "idle", hasCwd: true })).toEqual([]);
    expect(predictFollowUps({
      messages: [{ id: "u1", tone: "user", text: "hi" }, { id: "a1", text: "hello" }],
      changedFiles: [],
      status: "running",
      hasCwd: true
    })).toEqual([]);
  });
});
