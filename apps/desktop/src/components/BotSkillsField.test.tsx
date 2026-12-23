import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import type { SkillsMode } from "../types/app";
import type { Bot } from "../utils/bots";
import { BotSkillsField } from "./BotSkillsField";

const runtime = vi.hoisted(() => ({ tauri: true }));
vi.mock("../utils/botStore", async original => ({ ...await original<object>(), isTauriRuntime: () => runtime.tauri }));

beforeEach(() => { runtime.tauri = true; });

const answer = vi.fn(async () => ({ skills: [{ name: "adr", description: "记录一次重要的架构取舍", source: "bot", path: "/b/skills/adr/SKILL.md" }] }));

const bot = (patch: Partial<Bot> = {}): Bot => ({ id: "b", name: "甲", instructions: "i", memory: "", ...patch });
function setup(initial: Bot, { skillsMode = "default" as SkillsMode, cwd = "/p" as string | null, control = answer as unknown } = {}) {
  const changes = vi.fn();
  function Harness() {
    const [value, setValue] = useState(initial);
    return <BotSkillsField bot={value} skillsMode={skillsMode} cwd={cwd ?? undefined} client={{ submit: vi.fn(), control } as never}
      update={next => { changes(next); setValue(next); }} />;
  }
  render(<Harness />);
  return changes;
}
const box = (name: string) => screen.getByRole("checkbox", { name });
const row = (name: string) => box(name).closest(".bot-skill-row") as HTMLElement;
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve)); });

it("groups methods, tools and the bot's own skills, and only edits the draft", async () => {
  const changes = setup(bot({ home: "/b", bundledSkills: ["debugging"] }));
  await settle();
  expect(screen.getByText("Skills · 已选 1")).toBeInTheDocument();
  expect(within(screen.getByRole("group", { name: "方法" })).getAllByRole("checkbox")).toHaveLength(6);
  expect(within(screen.getByRole("group", { name: "工具" })).getAllByRole("checkbox")).toHaveLength(1);
  expect(screen.getByRole("group", { name: "机器人自己的（自动启用）" })).toHaveTextContent("adr记录一次重要的架构取舍");
  expect(box("系统化排错")).toBeChecked();
  expect(box("系统化排错")).toHaveAccessibleDescription(expect.stringContaining("先找原因再改"));
  fireEvent.click(box("完成前验证"));
  expect(changes).toHaveBeenLastCalledWith(expect.objectContaining({ bundledSkills: ["debugging", "verify"] }));
  fireEvent.click(box("系统化排错"));
  expect(changes).toHaveBeenLastCalledWith(expect.objectContaining({ bundledSkills: ["verify"] }));
});

it.each([["仅对话", { noTools: true }], ["只读", { policy: { access: "plan" as const } }]])(
  "limits a %s bot to three methods", async (_label, patch) => {
    const changes = setup(bot({ ...patch, bundledSkills: ["frontend-design", "debugging", "test-first", "verify"] }));
    await settle();
    expect(box("前端界面设计")).toBeEnabled();
    expect(row("前端界面设计")).toHaveTextContent("当前不生效");
    expect(box("需求澄清")).toBeDisabled();
    expect(row("需求澄清")).toHaveTextContent("最多 3 个");
    expect(box("完成前验证")).toBeEnabled();
    fireEvent.click(box("前端界面设计"));
    expect(changes).toHaveBeenLastCalledWith(expect.objectContaining({ bundledSkills: ["debugging", "test-first", "verify"] }));
    expect(box("前端界面设计")).toBeDisabled();
    expect(row("前端界面设计")).toHaveTextContent("需要允许使用工具");
  });

it("notes that tools wait for a project", async () => {
  setup(bot(), { cwd: null });
  await settle();
  expect(box("前端界面设计")).toBeEnabled();
  expect(row("前端界面设计")).toHaveTextContent("关联项目后生效");
});

it("is unavailable for a Codex bot", () => {
  setup(bot({ policy: { runtime: "codex" } }));
  expect(screen.getByText("Codex 不使用这里的 Skills")).toBeInTheDocument();
  for (const item of screen.getAllByRole("checkbox")) expect(item).toBeDisabled();
});

it("shows that skills are off, and lets unknown ones be removed", async () => {
  const changes = setup(bot({ bundledSkills: ["from-later", "verify"] }), { skillsMode: "off" });
  await settle();
  expect(screen.getByText("Skills 已在设置中关闭")).toBeInTheDocument();
  expect(screen.getByText("此版本没有这个技能")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "移除 from-later" }));
  expect(changes).toHaveBeenLastCalledWith(expect.objectContaining({ bundledSkills: ["verify"] }));
});
