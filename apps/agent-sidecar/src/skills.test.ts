import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { SidecarEnvelope } from "@app/protocol";

import { RunManager } from "./runManager.js";
import { claudeSkillsDir, parseSkill, scanSkillDir, scanSkills } from "./skills.js";

let root: string;
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), "botyard-skills-")); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

async function skill(dir: string, name: string, text = `---\nname: ${name}\ndescription: ${name} 的说明\n---\n正文`) {
  await mkdir(path.join(dir, name), { recursive: true });
  await writeFile(path.join(dir, name, "SKILL.md"), text);
  return path.join(dir, name);
}
const names = (items: { name: string }[]) => items.map(item => item.name);

describe("parseSkill", () => {
  it.each([
    ["plain values", "---\nname: 审查\ndescription: 查回归\n---", "审查", "查回归"],
    ["no name", "---\ndescription: 查回归\n---", "dir", "查回归"],
    ["quotes", "---\nname: \"a: b\"\ndescription: 'it''s \"x\"'\n---", "a: b", "it's \"x\""],
    ["folded", "---\ndescription: >\n  第一行\n  第二行\n---", "dir", "第一行 第二行"],
    ["literal", "---\ndescription: |-\n  第一行\n  第二行\nname: n\n---", "n", "第一行\n第二行"],
    ["CRLF and BOM", "\uFEFF---\r\nname: 审查\r\ndescription: 查回归\r\n---\r\n", "审查", "查回归"],
    ["no frontmatter", "# 标题\nname: x", "dir", ""]
  ])("reads %s", (_label, text, name, description) => {
    expect(parseSkill(text, "dir")).toEqual({ name, description });
  });
});

describe("scanSkillDir", () => {
  it("returns nothing for a missing directory", async () => {
    await expect(scanSkillDir(path.join(root, "absent"))).resolves.toEqual([]);
  });

  it("follows directory links and skips broken links and folders without SKILL.md", async () => {
    const dir = path.join(root, "skills");
    const elsewhere = await skill(path.join(root, "elsewhere"), "linked");
    await skill(dir, "plain");
    await symlink(elsewhere, path.join(dir, "linked"));
    await symlink(path.join(root, "gone"), path.join(dir, "broken"));
    await mkdir(path.join(dir, "empty"));
    await writeFile(path.join(dir, "stray.md"), "x");
    const found = await scanSkillDir(dir);
    expect(names(found)).toEqual(["linked", "plain"]);
    expect(found[1]).toEqual({ name: "plain", description: "plain 的说明", path: path.join(dir, "plain", "SKILL.md") });
  });

  it("reads only the first 64 KB and marks what it cannot use", async () => {
    const dir = path.join(root, "skills");
    await skill(dir, "big", "---\nname: big\n" + "#".repeat(70_000) + "\ndescription: 太靠后\n---");
    await skill(dir, "locked");
    await chmod(path.join(dir, "locked", "SKILL.md"), 0o000);
    await skill(dir, "ok");
    const found = await scanSkillDir(dir);
    expect(found.map(item => [item.name, item.problem])).toEqual([
      ["big", "missing_description"], ["locked", "unreadable"], ["ok", undefined]
    ]);
  });
});

describe("scanSkills", () => {
  const project = (dir: string) => path.join(dir, ".claude", "skills");

  it("walks from the working directory up to the repository root, listing each skill once", async () => {
    const repo = path.join(root, "repo");
    const cwd = path.join(repo, "a", "b");
    await mkdir(path.join(repo, ".git"), { recursive: true });
    await skill(project(cwd), "near");
    await skill(project(repo), "top");
    await skill(project(root), "outside");
    const user = path.join(root, "user");
    await skill(user, "mine");
    await symlink(path.join(user, "mine"), path.join(project(repo), "mine"));
    const found = await scanSkills({ cwd }, { userDir: user });
    expect(found.map(item => [item.name, item.source])).toEqual([["mine", "user"], ["near", "project"], ["top", "project"]]);
  });

  it("walks up to, but not into, the home folder outside a repository, as the CLI does", async () => {
    const home = path.join(root, "home");
    const cwd = path.join(home, "a", "b");
    await skill(project(cwd), "near");
    await skill(project(path.join(home, "a")), "parent");
    await skill(project(home), "personal-level");
    await skill(project(root), "beyond");
    const userDir = path.join(root, "none");
    expect(names(await scanSkills({ cwd }, { userDir, homeDir: home }))).toEqual(["near", "parent"]);
    expect(names(await scanSkills({ cwd: home }, { userDir, homeDir: home }))).toEqual([]);
    // Outside the home folder nothing stops the walk but the filesystem root.
    expect(names(await scanSkills({ cwd: path.join(root, "away") }, { userDir, homeDir: home }))).toEqual(["beyond"]);
  });

  it("lists bot skills and skips a bot whose home is not under the bots root", async () => {
    const bots = path.join(root, "bots");
    await skill(path.join(bots, "good", "skills"), "adr");
    await skill(path.join(root, "rogue", "skills"), "leak");
    const found = await scanSkills({ bots: [
      { id: "r", name: "越界", home: path.join(root, "rogue") },
      { id: "g", name: "架构师", home: path.join(bots, "good") }
    ] }, { userDir: path.join(root, "none"), botsRoot: bots });
    expect(found).toEqual([expect.objectContaining({ name: "adr", source: "bot", botId: "g", botName: "架构师" })]);
  });

  it("honours CLAUDE_CONFIG_DIR for the personal folder", () => {
    const before = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = root;
    expect(claudeSkillsDir()).toBe(path.join(root, "skills"));
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = before;
  });
});

describe("list_skills control", () => {
  async function send(payload: unknown) {
    const envelopes: SidecarEnvelope[] = [];
    const manager = new RunManager({ emit: envelope => void envelopes.push(envelope), query: () => { throw new Error("no query needed"); } });
    await manager.handle({ type: "control", runId: "r", requestId: "q", action: "list_skills", payload: payload as never });
    return envelopes[0];
  }

  it("answers without an active run", async () => {
    await skill(path.join(root, "repo", ".claude", "skills"), "only-project");
    const reply = await send({ cwd: path.join(root, "repo") });
    expect(reply).toMatchObject({ type: "control_result", action: "list_skills" });
    const skills = (reply as unknown as { result: { skills: { name: string }[] } }).result.skills;
    expect(names(skills)).toContain("only-project");
  });

  it.each([
    undefined, { extra: 1 }, { cwd: 3 }, { bots: {} }, { bots: [{ id: "a", name: "b" }] }, { bots: [{ id: "a", name: "b", home: "c", more: 1 }] }
  ])("rejects %j", async payload => {
    await expect(send(payload)).resolves.toMatchObject({ type: "control_error", message: "Invalid list_skills payload" });
  });
});

describe("market install records", () => {
  const record = { version: 1, repository: "anthropics/skills", id: "pdf", commit: "c".repeat(40), installedAt: "2026-12-22T00:00:00.000Z", files: {} };

  it("names the source and commit of a skill with a valid record", async () => {
    const dir = await skill(root, "pdf");
    await writeFile(path.join(dir, ".agentmatrix-source"), JSON.stringify(record));
    expect(await scanSkillDir(root)).toMatchObject([{ repository: "anthropics/skills", commit: "c".repeat(40) }]);
  });

  it.each([
    ["the old plain text", "anthropics/skills"],
    ["broken JSON", "{"],
    ["another repository", JSON.stringify({ ...record, repository: "other/repo" })],
    ["another folder's record", JSON.stringify({ ...record, id: "docx" })],
    ["an oversized record", JSON.stringify({ ...record, pad: "x".repeat(256 * 1024) })]
  ])("ignores %s but still lists the skill", async (_, text) => {
    const dir = await skill(root, "pdf");
    await writeFile(path.join(dir, ".agentmatrix-source"), text);
    const [found] = await scanSkillDir(root);
    expect(found!.name).toBe("pdf");
    expect(found).not.toHaveProperty("repository");
    expect(found).not.toHaveProperty("commit");
  });

  it("ignores a linked record", async () => {
    const dir = await skill(root, "pdf");
    await writeFile(path.join(root, "record"), JSON.stringify(record));
    await symlink(path.join(root, "record"), path.join(dir, ".agentmatrix-source"));
    expect((await scanSkillDir(root))[0]).not.toHaveProperty("repository");
  });
});
