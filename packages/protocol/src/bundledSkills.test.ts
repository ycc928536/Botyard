import { expect, it } from "vitest";
import { BUNDLED_SKILL_IDS, isBundledSkillId, isClaudeTurnRequest, isSidecarCommand } from "./index.js";

it("lists the seven bundled skills, methods first", () => {
  expect(BUNDLED_SKILL_IDS).toEqual(["debugging", "test-first", "verify", "clarify", "plan", "meeting-report", "frontend-design"]);
  expect(BUNDLED_SKILL_IDS.every(isBundledSkillId)).toBe(true);
  expect(["skill-creator", "xlsx", "../pdf", "", 1].some(isBundledSkillId)).toBe(false);
});

it("accepts only known bundled ids in a turn request", () => {
  const request = { id: "r", prompt: "p" };
  expect(isClaudeTurnRequest({ ...request, bundledSkills: ["debugging", "frontend-design"] })).toBe(true);
  expect(isClaudeTurnRequest({ ...request, bundledSkills: [...BUNDLED_SKILL_IDS] })).toBe(true);
  for (const bundledSkills of [["/etc/passwd"], ["nope"], "xlsx", [...BUNDLED_SKILL_IDS, "plan"]]) {
    expect(isClaudeTurnRequest({ ...request, bundledSkills })).toBe(false);
  }
});
