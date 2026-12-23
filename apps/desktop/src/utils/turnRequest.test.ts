import { expect, it } from "vitest";
import type { TranscriptItem } from "../types/app";
import { collectHistory, HISTORY_LIMIT } from "./turnRequest";

const item = (id: string, text: string, tone?: TranscriptItem["tone"], author?: string): TranscriptItem =>
  ({ id, text, ...(tone ? { tone } : {}), ...(author ? { author } : {}) });

it("keeps messages before the latest user turn, labelled by speaker", () => {
  const transcript = [
    item("a", "第一个问题", "user"),
    item("b", "第一个回答", "normal", "架构规划师"),
    item("c", "第二个问题", "user")
  ];
  expect(collectHistory(transcript)).toBe("用户：第一个问题\n架构规划师：第一个回答");
});

it("drops tool and error rows", () => {
  const transcript = [
    item("a", "问题", "user"),
    item("b", "Read: a.ts", "tool"),
    item("c", "请求失败", "error"),
    item("d", "回答", "normal"),
    item("e", "下一个问题", "user")
  ];
  expect(collectHistory(transcript)).toBe("用户：问题\n回答");
});

it("starts after contextStart so compacted history is excluded", () => {
  const transcript = [
    item("old", "压缩前的内容", "user"),
    item("boundary", "已压缩 · 开始新上下文", "subtle"),
    item("a", "压缩后的问题", "user"),
    item("b", "压缩后的回答", "normal"),
    item("c", "当前问题", "user")
  ];
  expect(collectHistory(transcript, "boundary")).toBe("用户：压缩后的问题\n压缩后的回答");
});

it("returns empty when contextStart no longer exists", () => {
  const transcript = [item("a", "问题", "user"), item("b", "回答", "normal"), item("c", "再问", "user")];
  expect(collectHistory(transcript, "deleted-id")).toBe("");
});

it("truncates to the limit, keeping the most recent text", () => {
  const transcript = [
    item("a", "x".repeat(50), "user"),
    item("b", "y".repeat(50), "normal"),
    item("c", "当前问题", "user")
  ];
  const result = collectHistory(transcript, undefined, 20);
  expect(result).toHaveLength(20);
  expect(result.endsWith("y")).toBe(true);
});

it("exposes the production limit used by App", () => {
  expect(HISTORY_LIMIT).toBe(12000);
});

it("bounds reference context while keeping early speakers and final evidence", async()=>{
  const {references,excerpt}=await import("./turnRequest");
  const text=references(["前端："+ "a".repeat(6000),"后端："+"b".repeat(8000),"验收证据：成功"],1000);
  expect(text.length).toBeLessThanOrEqual(1000);
  expect(text).toContain("前端：");
  expect(text).toContain("后端：");
  expect(text).toContain("验收证据：成功");
  expect(excerpt("x",0)).toBe("");
});

it("does not quote sub-agent text as the main reply", () => {
  expect(collectHistory([
    { id: "1", tone: "user", text: "问" },
    { id: "2", text: "内部过程", author: "子 Agent", subagent: true },
    { id: "3", text: "答" },
    { id: "4", tone: "user", text: "再问" }
  ])).toBe("用户：问\n答");
});
