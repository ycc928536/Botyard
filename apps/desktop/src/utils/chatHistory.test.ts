import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentSubmitRequest } from "../services/agentClient";
import type { TranscriptItem } from "../types/app";
import { planChatHistory, summarizeChat } from "./chatHistory";

let next = 0;
const row = (tone: TranscriptItem["tone"], text: string, more: object = {}): TranscriptItem => ({ id: `m${++next}`, text, tone, ...more });
const user = (text: string) => row("user", text);
const reply = (text: string) => row(undefined, text);
const long = (letter: string) => letter.repeat(1000);
const plan = (transcript: TranscriptItem[], more: object = {}) => planChatHistory({ transcript, promptLength: 10, ...more });

describe("planChatHistory", () => {
  it("sends a short conversation as it is, naming who said what", () => {
    expect(plan([user("甲"), reply("乙"), user("现在")])).toEqual({ summary: "", recent: "用户：甲\n助手：乙", summaryLimit: 3000 });
  });

  it("counts only what the user and the assistant said", () => {
    const rows = [user("甲"), row("tool", "ls"), row("error", "boom"), row("subtle", "提示"), row("team-notice", "分工"),
      reply("子代理"), reply("乙"), user("现在")];
    rows[5]!.subagent = true;
    expect(plan(rows).recent).toBe("用户：甲\n助手：乙");
  });

  it("compresses the older part, keeping whole recent messages", () => {
    const rows = [user(long("a")), reply(long("b")), user(long("c")), reply(long("d")), user("现在")];
    const result = plan(rows, { inputLimit: 6000 }); // prior 2995, half 1497
    expect(result.compress).toEqual({ source: `用户：${long("a")}\n助手：${long("b")}\n用户：${long("c")}`, until: rows[2]!.id, recent: `助手：${long("d")}` });
    expect(result.summaryLimit).toBe(998);
  });

  it("handles a single message longer than the whole budget", () => {
    const rows = [reply(long("a")), user("现在")];
    expect(plan(rows, { inputLimit: 1000 }).compress).toMatchObject({ recent: "", until: rows[0]!.id });
  });

  it("builds on the stored summary and only counts what came after it", () => {
    const rows = [user("旧"), reply("旧答"), user("新"), user("现在")];
    expect(plan(rows, { chatSummary: { text: "要点", until: rows[1]!.id } })).toEqual({ summary: "要点", recent: "用户：新", summaryLimit: 3000 });
    const grown = [user("旧"), reply(long("a")), reply(long("b")), user("现在")];
    const result = plan(grown, { chatSummary: { text: "要点", until: grown[0]!.id }, inputLimit: 4000 });
    expect(result.compress!.source.startsWith("要点\n助手：aaa")).toBe(true);
  });

  it("ignores a summary that is unknown or older than the context", () => {
    const rows = [user("旧"), row("subtle", "开始新上下文"), user("新"), user("现在")];
    for (const chatSummary of [{ text: "过期", until: "gone" }, { text: "过期", until: rows[0]!.id }]) {
      expect(plan(rows, { chatSummary, contextStart: rows[1]!.id })).toEqual({ summary: "", recent: "用户：新", summaryLimit: 3000 });
    }
    expect(plan(rows, { contextStart: "gone" }).recent).toBe("");
  });

  it("stays within a small bot's limit", () => {
    const rows = Array.from({ length: 30 }, (_, i) => (i % 2 ? reply : user)(long("x").slice(0, 100))).concat(user("现在"));
    const result = plan(rows, { inputLimit: 1000, promptLength: 200 });
    expect(result.summaryLimit).toBe(133);
    expect(result.compress!.recent.length).toBeLessThanOrEqual(200);
    expect(result.compress!.source.length).toBeLessThanOrEqual(1000);
    expect(plan(rows, { inputLimit: 100, promptLength: 200 })).toEqual({ summary: "", recent: "", summaryLimit: 0 });
  });
});

describe("summarizeChat", () => {
  afterEach(() => vi.useRealTimers());
  const request = { threadId: "t", prompt: "原消息", apiKey: "k", baseUrl: "https://x.test", model: "m", cwd: "/repo",
    images: [{ path: "/p" }], botHome: "/bot", skills: ["a"], systemPrompt: "人设" } as AgentSubmitRequest;
  const source = "用户：" + "问".repeat(300) + "\n助手：" + "答".repeat(300);
  const run = (events: unknown[], more: object = {}) => {
    const submit = vi.fn(async function* (_request: AgentSubmitRequest) { yield* events as never[]; });
    return { submit, result: summarizeChat({ client: { submit }, request, source, limit: 100, cancelled: () => false, ...more }) };
  };

  it("asks the same model with no tools, project, images or persona", async () => {
    const { submit, result } = run([{ type: "result", subtype: "success", result: "摘要" }]);
    expect(await result).toEqual({ text: "摘要", extracted: false });
    expect(submit.mock.calls[0]![0]).toEqual({
      threadId: "t", apiKey: "k", baseUrl: "https://x.test", model: "m", prompt: source,
      systemPrompt: expect.stringContaining("不超过 100 字"),
      tools: [], allowedTools: [], mcpServers: {}, settingSources: [], maxTurns: 1, persistSession: false, permissionMode: "plan",
    });
  });

  it("joins streamed text and never exceeds the limit", async () => {
    const { result } = run([{ type: "text_delta", text: "长".repeat(200) }, { type: "result", subtype: "success" }]);
    expect((await result)!.text).toHaveLength(100);
  });

  it.each([
    ["an error", [{ type: "error", message: "no" }]],
    ["a failed result", [{ type: "result", subtype: "error_api", result: "no" }]],
    ["an empty answer", [{ type: "result", subtype: "success", result: " " }]],
  ])("falls back to the openings of each message on %s", async (_name, events) => {
    const value = (await run(events).result)!;
    expect(value.extracted).toBe(true);
    expect(value.text).toMatch(/^用户：问+…\n助手：答+…$/);
    expect(value.text.length).toBeLessThanOrEqual(100);
  });

  it("gives up after a minute and stops the request", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn(async () => {});
    const client = { cancel, submit: async function* () { await new Promise(() => {}); } };
    const result = summarizeChat({ client, request, source, limit: 100, cancelled: () => false });
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await result)!.extracted).toBe(true);
    expect(cancel).toHaveBeenCalledWith("t");
  });

  it("returns nothing once the user stops", async () => {
    vi.useFakeTimers();
    let stopped = false;
    const client = { submit: async function* () { await new Promise(() => {}); } };
    const result = summarizeChat({ client, request, source, limit: 100, cancelled: () => stopped });
    stopped = true;
    await vi.advanceTimersByTimeAsync(500);
    expect(await result).toBeUndefined();
  });
});
