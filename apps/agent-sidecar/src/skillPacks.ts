import { createHash, randomUUID } from "node:crypto";
import { mkdir, readlink, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

import type { ClaudeTurnRequest } from "@app/protocol";

import { resolveBotHome } from "./botMcp.js";
import { cleanBundledSkills, prepareBundledSkills } from "./bundledSkills.js";
import type { createSdkQueryArgs } from "./runner.js";
import { claudeSkillsDir, scanSkillDir } from "./skills.js";

type Options = ReturnType<typeof createSdkQueryArgs>["options"];

/** Replaces `target` in one rename, so a run reading the pack never sees it half made. */
async function replace(target: string, create: (temporary: string) => Promise<void>) {
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await create(temporary);
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function link(target: string, source: string) {
  if (await readlink(target).catch(() => undefined) !== source) await replace(target, file => symlink(source, file));
}

/**
 * A plugin holding nothing but a manifest and links to skills: no hooks, commands or settings.
 * `source` is either a whole skills folder or one folder per skill name.
 */
async function writePack(dir: string, name: string, source: string | Record<string, string>) {
  await mkdir(path.join(dir, ".claude-plugin"), { recursive: true });
  const manifest = path.join(dir, ".claude-plugin", "plugin.json");
  await replace(manifest, file => writeFile(file, JSON.stringify({ name, version: "0.0.0" })));
  const skills = path.join(dir, "skills");
  if (typeof source === "string") return link(skills, source);
  await mkdir(skills, { recursive: true });
  for (const [skill, folder] of Object.entries(source)) await link(path.join(skills, skill), folder);
}

/** Skills the model can see: a plugin skill without a description is invisible to it. */
async function described(source: string) {
  return (await scanSkillDir(source)).filter(item => !item.problem);
}

/** Loads personal, bot and bundled skills as local plugins, editing `options` in place. */
export async function applySkillPacks(
  options: Options,
  request: ClaudeTurnRequest,
  deps: { packsRoot?: string; userDir?: string; botsRoot?: string; bundledSource?: string; bundledRoot?: string } = {},
): Promise<{ warning?: string }> {
  const tools = options.tools;
  if ((Array.isArray(options.skills) && !options.skills.length) || (Array.isArray(tools) && !tools.includes("Skill"))) return {};
  const packsRoot = deps.packsRoot ?? path.join(homedir(), ".agentmatrix", "skill-packs");
  const problems: string[] = [];
  const failed = (error: unknown) => problems.push(error instanceof Error ? error.message : String(error));
  const plugins: string[] = [];
  const wanted: { dir: string; name: "personal" | "bot"; source: string; skills: string[] }[] = [];
  try {
    // With a custom key or address the CLI no longer reads user settings, personal skills included.
    if ((request.apiKey?.trim() || request.baseUrl?.trim()) && (request.settingSources?.includes("user") ?? true)) {
      const source = deps.userDir ?? claudeSkillsDir();
      const skills = await described(source);
      if (skills.length) wanted.push({ dir: "personal", name: "personal", source, skills: skills.map(item => item.name) });
    }
    if (request.botHome) {
      const home = await resolveBotHome(request.botHome, deps.botsRoot);
      const source = path.join(home, "skills");
      const skills = await described(source);
      if (skills.length) {
        wanted.push({ dir: `bot-${path.basename(home)}`, name: "bot", source: await realpath(source), skills: skills.map(item => item.name) });
      }
    }
    for (const pack of wanted) await writePack(path.join(packsRoot, pack.dir), pack.name, pack.source);
    plugins.push(...wanted.map(pack => path.join(packsRoot, pack.dir)));
  } catch (error) {
    // A half built set is not loaded; the bundled pack below does not depend on it.
    wanted.length = 0;
    failed(error);
  }
  const bundled: string[] = [];
  if (request.bundledSkills?.length) {
    try {
      const ids = [...new Set(request.bundledSkills)].sort();
      const { version, dirs } = await prepareBundledSkills(ids, { sourceDir: deps.bundledSource, targetRoot: deps.bundledRoot });
      const hash = createHash("sha256").update([version, ...ids].join("\n")).digest("hex").slice(0, 12);
      const dir = path.join(packsRoot, `botyard-${hash}`);
      await writePack(dir, "botyard", dirs);
      plugins.push(dir);
      bundled.push(...ids.map(id => `botyard:${id}`));
      void cleanBundledSkills([version], deps.bundledRoot).catch(() => {});
    } catch (error) {
      failed(error);
    }
  }
  const result = problems.length ? { warning: `技能没有加载：${problems.join("；")}` } : {};
  if (!plugins.length) return result;
  options.plugins = [
    ...(options.plugins ?? []),
    ...plugins.map(dir => ({ type: "local" as const, path: dir, skipMcpDiscovery: true })),
  ];
  const selected = options.skills;
  if (Array.isArray(selected)) {
    const personal = wanted.find(pack => pack.name === "personal")?.skills ?? [];
    options.skills = [...new Set([...selected, ...personal.filter(name => selected.includes(name)).map(name => "personal:" + name)])];
  }
  const own = wanted.find(pack => pack.name === "bot")?.skills.map(name => `bot:${name}`) ?? [];
  if (Array.isArray(options.skills)) options.skills = [...new Set([...options.skills, ...own, ...bundled])];
  if (!own.length) return result;
  const note = `你自己的技能：${own.join("、")}。与任务相关时，先用 Skill 工具加载再执行。`;
  if (typeof options.systemPrompt === "string" || options.systemPrompt === undefined) {
    options.systemPrompt = [options.systemPrompt, note].filter(Boolean).join("\n\n");
  }
  return result;
}
