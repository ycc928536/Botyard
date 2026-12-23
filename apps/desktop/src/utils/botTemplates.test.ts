import { describe, expect, it } from "vitest";
import { botFromTemplate, botTemplates } from "./botTemplates";

describe("bot templates", () => {
  it("offers unique, fully described templates", () => {
    expect(botTemplates.length).toBeGreaterThanOrEqual(8);
    expect(new Set(botTemplates.map(t => t.name)).size).toBe(botTemplates.length);
    expect(new Set(botTemplates.map(t => t.id)).size).toBe(botTemplates.length);
    for (const template of botTemplates) {
      expect(template.soul.length).toBeGreaterThan(20);
      expect(template.emoji).toBeTruthy();
      for (const skill of template.skills ?? []) expect(skill.name).toMatch(/^[a-z0-9-]+$/);
    }
  });

  it("gives every built-in skill the frontmatter a plugin skill needs to be visible", () => {
    const skills = botTemplates.flatMap(template => template.skills ?? []);
    expect(skills.length).toBeGreaterThan(0);
    for (const skill of skills) {
      const frontmatter = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(skill.body);
      expect(frontmatter?.[1]).toBe(skill.name);
      expect(frontmatter?.[2]?.trim()).toBeTruthy();
    }
  });

  it("creates an unsaved draft without sharing skill objects", () => {
    const template = botTemplates.find(t => t.skills)!;
    const draft = botFromTemplate(template);
    expect(draft.id).toBe("");
    expect(draft.instructions).toBe(template.soul);
    draft.skills![0]!.body = "changed";
    expect(template.skills![0]!.body).not.toBe("changed");
  });
});

it("gives every working template its method, output and limits", () => {
  for (const template of botTemplates.filter(t => !["office", "research", "assistant"].includes(t.id))) {
    for (const part of ["\n做法：", "\n输出：", "\n边界："]) expect(template.soul, template.id).toContain(part);
  }
});
