import { describe, expect, it } from "vitest";

import type { Bot } from "./bots";
import { DEFAULT_AGENT_SYSTEM_PROMPT } from "../constants";
import { BASELINES, composeTurnPrompt, promptMode } from "./systemPrompts";

const bot = (more: Partial<Bot> = {}): Bot => ({ id: "b", name: "甲", instructions: "", memory: "", ...more });

describe("prompt mode", () => {
  it.each([
    ["nothing", {}, "chat"],
    ["a project", { cwd: "/p" }, "write"],
    ["an empty tool set", { cwd: "/p", tools: [] }, "chat"],
    ["a chat-only bot", { cwd: "/p", bot: bot({ noTools: true }) }, "chat"],
    ["plan permission", { cwd: "/p", permissionMode: "plan" }, "read"],
    ["a plan-only bot", { cwd: "/p", bot: bot({ policy: { access: "plan" } }) }, "read"],
    ["only reading tools", { cwd: "/p", tools: ["Read", "Grep"] }, "read"],
    ["a shell", { cwd: "/p", tools: ["Read", "Bash"] }, "write"],
    ["an editor", { cwd: "/p", tools: ["Edit"] }, "write"],
    ["a tool preset", { cwd: "/p", tools: { type: "preset", preset: "claude_code" } }, "write"],
    ["plan permission without a project", { permissionMode: "plan" }, "chat"]
  ] as const)("%s", (_name, turn, mode) => {
    expect(promptMode(turn as never)).toBe(mode);
  });
});

it("states each baseline's limits", () => {
  expect(BASELINES.write).toContain("不覆盖、不还原、不丢弃");
  expect(BASELINES.write).toContain("没运行过的不说通过");
  expect(BASELINES.read).toContain("尚未执行");
  expect(BASELINES.chat).toContain("仅对话模式");
  expect(BASELINES.chat).toContain("没有工具");
  expect(BASELINES.chat).not.toContain("改完运行");
});

describe("composed turn prompt", () => {
  const opening = DEFAULT_AGENT_SYSTEM_PROMPT.split("\n")[0]!;
  const compose = (turn: Partial<Parameters<typeof composeTurnPrompt>[0]>) =>
    composeTurnPrompt({ mode: "write", codex: false, userPrompt: "  先给风险  ", ...turn });

  it("keeps the full default for a writing SDK chat", () => {
    const text = compose({ inlineSkills: ["debugging"] });
    expect(text.startsWith(DEFAULT_AGENT_SYSTEM_PROMPT)).toBe(true);
    expect(text).toContain("Additional user system instructions:\n先给风险");
    expect(text).not.toContain("工作底线");
    expect(text.split("方法：系统化排错")).toHaveLength(2);
    expect(text).toContain("方法：系统化排错");
  });

  it("adds the read-only baseline to a reading SDK chat", () => {
    const text = compose({ mode: "read" });
    expect(text.startsWith(opening)).toBe(true);
    expect(text.endsWith(BASELINES.read)).toBe(true);
  });

  it("sends a chat without tools only what applies to it", () => {
    const text = compose({ mode: "chat" });
    expect(text).toBe(`${BASELINES.chat}\n\n用户的附加要求：\n先给风险`);
    expect(text).not.toContain(opening);
  });

  it("does not repeat the default prompt to Codex", () => {
    const text = compose({ codex: true });
    expect(text).not.toContain(opening);
    expect(text).toBe(`${BASELINES.write}\n\n用户的附加要求：\n先给风险`);
    expect(compose({ codex: true, userPrompt: " " })).toBe(BASELINES.write);
  });

  const member = bot({ home: "/h/b", instructions: "验证回归", memory: "- 2026-12-18 用 pnpm" });

  it("orders baseline, extra instructions, role and skill note for a bot", () => {
    const text = compose({ bot: member, inlineSkills: ["debugging"] });
    const order = ["工作底线", "先给风险", "「甲」", "方法：系统化排错"].map(part => text.indexOf(part));
    expect(order.every(index => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(text).toContain("bot_memory");
    expect(text).not.toContain(opening);
    expect(text.split("方法：系统化排错")).toHaveLength(2);
  });

  it("does not promise memory tools to Codex or reading bots", () => {
    expect(compose({ bot: member, codex: true })).not.toContain("bot_memory");
    expect(compose({ bot: member, mode: "read" })).not.toContain("bot_memory");
  });

  it("leaves the first-run rules out of group work", () => {
    expect(compose({ bot: member })).toContain("soul_append");
    expect(compose({ bot: member, team: true })).not.toContain("soul_append");
  });
});

it("keeps the default prompt short and free of conflicting rules", () => {
  expect(DEFAULT_AGENT_SYSTEM_PROMPT.length).toBeLessThan(3200);
  for (const rule of ["A question gets an answer, not an edit", "If the user declines an action", "Stop only processes you started", "path/to/file.ts:42"]) {
    expect(DEFAULT_AGENT_SYSTEM_PROMPT).toContain(rule);
  }
  expect(DEFAULT_AGENT_SYSTEM_PROMPT).not.toContain("telemetry");
});

it.each([
  ["Codex with an empty tool set can still read", { cwd: "/p", tools: [], codex: true }, "read"],
  ["Codex without a project", { tools: [], codex: true }, "chat"],
  ["a chat-only bot on Codex", { cwd: "/p", tools: [], codex: true, bot: bot({ noTools: true }) }, "chat"],
  ["the SDK with an empty tool set", { cwd: "/p", tools: [] }, "chat"],
] as const)("%s", (_name, turn, mode) => {
  expect(promptMode(turn as never)).toBe(mode);
});
