import { afterEach, describe, expect, it } from "vitest";

import { botFromTemplate, botTemplates } from "./botTemplates";
import { loadBots, saveBot, saveBuiltinPolicy, initBots } from "./bots";
import { buildBotPreamble } from "./botPreamble";

afterEach(() => localStorage.clear());

describe("bundled skills on bots", () => {
  it("survives save, reload, copy and built-in settings, keeping ids it does not know", async () => {
    const saved = await saveBot({ id: "b1", name: "甲", instructions: "做事", memory: "", bundledSkills: ["debugging", "later"] });
    expect(saved.bundledSkills).toEqual(["debugging", "later"]);
    expect(loadBots().find(bot => bot.id === "b1")?.bundledSkills).toEqual(["debugging", "later"]);
    const copy = await saveBot({ ...loadBots().find(bot => bot.id === "b1")!, id: "b2", name: "乙" });
    expect(copy.bundledSkills).toEqual(["debugging", "later"]);
    const builtin = loadBots().find(bot => bot.builtin)!;
    await saveBuiltinPolicy({ ...builtin, bundledSkills: ["verify"] });
    expect(loadBots().find(bot => bot.id === builtin.id)?.bundledSkills).toEqual(["verify"]);
    await initBots();
    expect(loadBots().find(bot => bot.id === builtin.id)?.bundledSkills).toEqual(["verify"]);
  });

  it("leaves older bots without the field", async () => {
    await saveBot({ id: "old", name: "旧", instructions: "做事", memory: "" });
    expect(loadBots().find(bot => bot.id === "old")).not.toHaveProperty("bundledSkills");
  });

  it("gives each template its own starting set", () => {
    expect(Object.fromEntries(botTemplates.map(template => [template.id, botFromTemplate(template).bundledSkills]))).toEqual({
      office: ["meeting-report"], assistant: ["meeting-report"], product: ["clarify", "plan"], requirements: ["clarify"],
      architect: ["plan"], developer: ["debugging", "test-first", "verify"], tester: ["debugging", "test-first", "verify"],
      deployer: ["verify"], writer: ["verify"], performance: ["debugging"], data: undefined,
      reviewer: undefined, research: undefined,
    });
  });

  it("writes inline methods into the preamble under their names", () => {
    const text = buildBotPreamble({ id: "b", name: "甲", instructions: "做事", memory: "" }, { inlineSkills: ["debugging", "verify"] });
    expect(text).toContain("方法：系统化排错\n\n# 系统化排错");
    expect(text).toContain("方法：完成前验证\n\n# 完成前验证");
  });
});
