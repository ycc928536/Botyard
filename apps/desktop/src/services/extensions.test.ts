import { expect, it, vi } from "vitest";
import { listSkills } from "./extensions";

it("asks the sidecar for skills and returns them", async () => {
  const skills = [{ name: "pdf", description: "处理 PDF", source: "user", path: "/h/.claude/skills/pdf/SKILL.md" }];
  const control = vi.fn(async () => skills);
  await expect(listSkills({ submit: vi.fn(), control } as never, { cwd: "/repo" })).resolves.toEqual(skills);
  expect(control).toHaveBeenCalledWith(expect.any(String), "list_skills", { cwd: "/repo" });
});

it("fails instead of showing an empty list when the client cannot list", async () => {
  await expect(listSkills({ submit: vi.fn() } as never, {})).rejects.toThrow("需要在桌面端查看本机技能");
  await expect(listSkills({ submit: vi.fn(), control: async () => undefined } as never, {})).rejects.toThrow("没有返回技能列表");
});
