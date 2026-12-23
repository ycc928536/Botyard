import { describe, expect, it } from "vitest";

import { bundledSkills, methodSkillBody } from "../data/bundledSkills";
import type { Bot } from "./bots";
import { planBundledSkills, prepareBundledTurn } from "./bundledSkills";

const methods = ["debugging", "test-first", "verify", "clarify", "plan", "meeting-report"];
const all = [...methods, "frontend-design"];

describe("bundled skill data", () => {
  it("lists the shipped catalog and the method texts without frontmatter", () => {
    expect(bundledSkills.map(skill => skill.id)).toEqual(all);
    for (const id of methods) {
      expect(methodSkillBody(id)).toMatch(/^# /);
    }
    expect(methodSkillBody("frontend-design")).toBeUndefined();
  });
});

const bot = (patch: Partial<Bot> = {}): Bot => ({ id: "b", name: "b", instructions: "i", memory: "", ...patch });
const chosen = ["frontend-design", "debugging", "test-first", "unknown", "verify", "clarify"];
const base = { skillsMode: "default" as const, skillsList: [] as string[], tools: undefined, hasProject: true, codex: false };
const nothing = { load: [], inline: [], dropped: [] };
const three = { load: [], inline: ["debugging", "test-first", "verify"], dropped: ["clarify"] };
const list = ["pdf", "botyard:frontend-design", "botyard:debugging", "botyard:nope", "botyard:test-first", "botyard:verify", "botyard:plan"];

describe("planBundledSkills", () => {
  it.each([
    ["Codex", { codex: true, bot: bot({ bundledSkills: chosen }) }, nothing],
    ["skills off", { skillsMode: "off" as const, bot: bot({ bundledSkills: chosen, noTools: true }) }, nothing],
    ["a chat-only bot", { bot: bot({ bundledSkills: chosen, noTools: true }) }, three],
    ["a read-only bot", { bot: bot({ bundledSkills: chosen, policy: { access: "plan" } }) }, three],
    ["a bot without a project", { bot: bot({ bundledSkills: chosen }), hasProject: false }, three],
    ["a bot without the Skill tool", { bot: bot({ bundledSkills: chosen }), tools: ["Read"] }, three],
    ["a bot with the preset tools", { bot: bot({ bundledSkills: chosen }), tools: { type: "preset", preset: "claude_code" } },
      { load: ["frontend-design", "debugging", "test-first", "verify", "clarify"], inline: [], dropped: [] }],
    ["a bot with nothing chosen", { bot: bot() }, nothing],
    ["no bot, no project, a list", { hasProject: false, skillsMode: "list" as const, skillsList: list },
      { load: [], inline: ["debugging", "test-first", "verify"], dropped: ["plan"] }],
    ["no bot, no project, default", { hasProject: false }, nothing],
    ["no bot, no Skill tool, all", { tools: [], skillsMode: "all" as const }, nothing],
    ["no bot, default", {}, { load: all, inline: [], dropped: [] }],
    ["no bot, all", { skillsMode: "all" as const }, { load: all, inline: [], dropped: [] }],
    ["no bot, a list", { skillsMode: "list" as const, skillsList: list },
      { load: ["frontend-design", "debugging", "test-first", "verify", "plan"], inline: [], dropped: [] }],
  ])("handles %s", (_name, patch, expected) => {
    expect(planBundledSkills({ ...base, ...patch })).toEqual(expected);
  });
});

describe("prepareBundledTurn", () => {
  const prepare = (patch: object) => prepareBundledTurn({ skillsMode: "default", skillsList: [], cwd: "/p", codex: false, ...patch });

  it("adds a bot's skills to an explicit list so the list cannot silently switch them off", () => {
    expect(prepare({ bot: bot({ bundledSkills: ["debugging"] }), skillsMode: "list", skillsList: [] }))
      .toMatchObject({ bundledSkills: ["debugging"], skills: ["botyard:debugging"] });
    expect(prepare({ skillsMode: "list", skillsList: ["pdf", "botyard:verify"] }))
      .toMatchObject({ bundledSkills: ["verify"], skills: ["pdf", "botyard:verify"] });
    expect(prepare({ bot: bot({ bundledSkills: ["debugging"] }) })).not.toHaveProperty("skills");
  });

  it("names what did not fit into the prompt", () => {
    expect(prepare({ bot: bot({ noTools: true, bundledSkills: ["debugging", "test-first", "verify", "clarify", "plan"] }) }))
      .toMatchObject({ inline: ["debugging", "test-first", "verify"], droppedNote: "当前只能使用 3 个方法类 Skills，未使用：需求澄清、写实施计划" });
  });
});
