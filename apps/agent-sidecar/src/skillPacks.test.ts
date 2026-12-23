import { lstat, mkdir, mkdtemp, readdir, readFile, readlink, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isHostNotice, type ClaudeTurnRequest } from "@app/protocol";

import { applySkillPacks } from "./skillPacks.js";

let root: string;
let deps: { packsRoot: string; userDir: string; botsRoot: string };
let botHome: string;

async function skill(dir: string, name: string, description = "说明") {
  await mkdir(path.join(dir, name), { recursive: true });
  await writeFile(path.join(dir, name, "SKILL.md"), `---\nname: ${name}\n${description ? `description: ${description}\n` : ""}---\n`);
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "botyard-packs-"));
  deps = { packsRoot: path.join(root, "packs"), userDir: path.join(root, "user"), botsRoot: path.join(root, "bots") };
  botHome = path.join(deps.botsRoot, "arch");
  await skill(deps.userDir, "mine");
  await skill(path.join(botHome, "skills"), "adr");
  await skill(path.join(botHome, "skills"), "review-checklist");
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const request = (patch: Partial<ClaudeTurnRequest> = {}) => ({ id: "r", prompt: "p", botHome, apiKey: "sk-fake", ...patch }) as ClaudeTurnRequest;

async function apply(patch: Partial<ClaudeTurnRequest> = {}, extra: Record<string, unknown> = {}) {
  const options = { systemPrompt: "基础", skills: patch.skills, tools: patch.tools, plugins: patch.plugins, ...extra } as Record<string, any>;
  const result = await applySkillPacks(options as never, request(patch), deps);
  return { options, result, packs: ((options.plugins ?? []) as { path: string }[]).map(item => path.basename(item.path)) };
}

describe("applySkillPacks", () => {
  it("builds link-only plugins after the user's own", async () => {
    const own = { type: "local" as const, path: "/mine" };
    const { options, result } = await apply({ plugins: [own] });
    expect(result).toEqual({});
    expect(options.plugins).toEqual([own,
      { type: "local", path: path.join(deps.packsRoot, "personal"), skipMcpDiscovery: true },
      { type: "local", path: path.join(deps.packsRoot, "bot-arch"), skipMcpDiscovery: true }]);
    for (const [pack, name, source] of [["personal", "personal", deps.userDir], ["bot-arch", "bot", path.join(botHome, "skills")]] as const) {
      const dir = path.join(deps.packsRoot, pack);
      expect((await readdir(dir)).sort()).toEqual([".claude-plugin", "skills"]);
      expect(await readdir(path.join(dir, ".claude-plugin"))).toEqual(["plugin.json"]);
      expect(JSON.parse(await readFile(path.join(dir, ".claude-plugin", "plugin.json"), "utf8"))).toEqual({ name, version: "0.0.0" });
      expect(await readlink(path.join(dir, "skills"))).toContain(path.basename(source));
    }
    expect(options.systemPrompt).toBe("基础\n\n你自己的技能：bot:adr、bot:review-checklist。与任务相关时，先用 Skill 工具加载再执行。");
  });

  it.each([
    ["no custom key or address", { apiKey: undefined }, ["bot-arch"]],
    ["a custom address", { apiKey: undefined, baseUrl: "http://x" }, ["personal", "bot-arch"]],
    ["user settings still wanted", { settingSources: ["user", "project"] }, ["personal", "bot-arch"]],
    ["user settings excluded by the user", { settingSources: ["project"] }, ["bot-arch"]]
  ])("loads the right packs with %s", async (_label, patch, packs) => {
    expect((await apply(patch as Partial<ClaudeTurnRequest>)).packs).toEqual(packs);
  });

  it("loads nothing when skills are off or the Skill tool is unavailable", async () => {
    for (const patch of [{ skills: [] as string[] }, { tools: ["Read"] }]) {
      const { options, packs } = await apply(patch);
      expect(packs).toEqual([]);
      expect(options.systemPrompt).toBe("基础");
    }
  });

  it("adds bot skills to a chosen list and leaves all or default alone", async () => {
    expect((await apply({ skills: ["proj"] })).options.skills).toEqual(["proj", "bot:adr", "bot:review-checklist"]);
    expect((await apply({ skills: "all" })).options.skills).toBe("all");
    expect((await apply()).options.skills).toBeUndefined();
  });

  it("makes no pack without a described skill", async () => {
    await rm(deps.userDir, { recursive: true });
    await rm(path.join(botHome, "skills"), { recursive: true });
    await skill(path.join(botHome, "skills"), "silent", "");
    const { packs, options } = await apply();
    expect(packs).toEqual([]);
    expect(options.systemPrompt).toBe("基础");
  });

  it("survives concurrent runs, follows a moved source and keeps a correct link", async () => {
    await Promise.all(Array.from({ length: 20 }, () => apply()));
    const link = path.join(deps.packsRoot, "personal", "skills");
    const first = await lstat(link);
    await apply();
    expect((await lstat(link)).ino).toBe(first.ino);
    deps.userDir = path.join(root, "moved");
    await skill(deps.userDir, "other");
    await apply();
    expect(await readdir(link)).toEqual(["other"]);
    expect(await readdir(path.join(deps.packsRoot, "personal"))).toHaveLength(2);
  });

  it("warns and carries on when the pack cannot be written", async () => {
    await writeFile(deps.packsRoot, "not a directory");
    const { result, packs, options } = await apply();
    expect(result.warning).toMatch(/^技能没有加载：/);
    expect(packs).toEqual([]);
    expect(options.systemPrompt).toBe("基础");
  });
});

it("marks the app's own notices as not being model work", () => {
  expect(isHostNotice({ type: "sdk_message", messageType: "skills_warning" })).toBe(true);
  expect(isHostNotice({ type: "sdk_message", messageType: "mcp_status" })).toBe(true);
  expect(isHostNotice({ type: "sdk_message", messageType: "rate_limit_event" })).toBe(false);
  expect(isHostNotice({ type: "text_delta" })).toBe(false);
});

describe("bundled skills pack", () => {
  const version = "0123456789ab";
  let bundled: { bundledSource: string; bundledRoot: string };
  beforeEach(async () => {
    bundled = { bundledSource: path.join(root, "source"), bundledRoot: path.join(root, "bundled") };
    const files: Record<string, string> = {};
    for (const id of ["debugging", "xlsx", "pdf"]) {
      await skill(bundled.bundledSource, id);
      files[`${id}/SKILL.md`] = createHash("sha256").update(await readFile(path.join(bundled.bundledSource, id, "SKILL.md"))).digest("hex");
    }
    await writeFile(path.join(bundled.bundledSource, "manifest.json"), JSON.stringify({ version, files }));
    Object.assign(deps, bundled);
  });
  const only = { botHome: undefined, apiKey: undefined };
  const botyard = (options: Record<string, any>) => ((options.plugins ?? []) as { path: string }[]).map(item => item.path);

  it("links just the chosen skills into one plugin", async () => {
    const { options, result } = await apply({ ...only, bundledSkills: ["xlsx", "debugging"] });
    expect(result).toEqual({});
    const [dir] = botyard(options);
    expect(path.basename(dir)).toMatch(/^botyard-[0-9a-f]{12}$/);
    expect(options.plugins).toEqual([{ type: "local", path: dir, skipMcpDiscovery: true }]);
    expect(JSON.parse(await readFile(path.join(dir, ".claude-plugin", "plugin.json"), "utf8"))).toEqual({ name: "botyard", version: "0.0.0" });
    expect((await readdir(path.join(dir, "skills"))).sort()).toEqual(["debugging", "xlsx"]);
    expect(await readlink(path.join(dir, "skills", "xlsx"))).toBe(path.join(bundled.bundledRoot, version, "xlsx"));
    expect(options.systemPrompt).toBe("基础");
  });

  it("uses one folder per choice and content version", async () => {
    const dir = async (ids: string[]) => botyard((await apply({ ...only, bundledSkills: ids })).options)[0];
    const first = await dir(["debugging", "xlsx"]);
    expect(await dir(["xlsx", "debugging"])).toBe(first);
    expect(await dir(["pdf"])).not.toBe(first);
  });

  it("adds the plugin names to a skills list", async () => {
    const { options } = await apply({ ...only, bundledSkills: ["debugging"], skills: ["proj"] });
    expect(options.skills).toEqual(["proj", "botyard:debugging"]);
    expect((await apply({ ...only, bundledSkills: ["debugging"], skills: ["botyard:debugging"] })).options.skills).toEqual(["botyard:debugging"]);
  });

  it.each([
    ["nothing chosen", { bundledSkills: [] }],
    ["skills are off", { bundledSkills: ["debugging"], skills: [] }],
    ["the Skill tool is not available", { bundledSkills: ["debugging"], tools: ["Read"] }],
  ])("is left out when %s", async (_label, patch) => {
    expect(botyard((await apply({ ...only, ...patch })).options)).toEqual([]);
  });

  it("warns and keeps the other packs when the files are damaged", async () => {
    await writeFile(path.join(bundled.bundledSource, "debugging", "SKILL.md"), "changed");
    const { options, result, packs } = await apply({ bundledSkills: ["debugging"], skills: ["proj"] });
    expect(result.warning).toBe("技能没有加载：自带技能文件不完整，请重新安装 Botyard");
    expect(packs).toEqual(["personal", "bot-arch"]);
    expect(options.skills).not.toContain("botyard:debugging");
  });
});
