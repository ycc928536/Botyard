/** What the real CLI would offer the model. No prompt is ever sent, so nothing calls a model. */
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { query } from "@anthropic-ai/claude-agent-sdk";

import type { ClaudeTurnRequest } from "@app/protocol";

import { createSdkQueryArgs } from "./runner.js";
import { applySkillPacks } from "./skillPacks.js";
import { scanSkills } from "./skills.js";

let root: string, repo: string, botHome: string, loose: string;
async function skill(dir: string, name: string) {
  await mkdir(path.join(dir, name), { recursive: true });
  await writeFile(path.join(dir, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${name} probe skill\n---\nbody`);
}

beforeAll(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "botyard-cli-skills-")));
  repo = path.join(root, "work", "repo");
  loose = path.join(root, "loose", "inner");
  await mkdir(loose, { recursive: true });
  await skill(path.join(root, "work", ".claude", "skills"), "above-probe");
  await skill(path.join(root, "loose", ".claude", "skills"), "outer-probe");
  await skill(path.join(loose, ".claude", "skills"), "inner-probe");
  await skill(path.join(root, ".claude", "skills"), "home-probe");
  botHome = path.join(root, "bots", "arch");
  await mkdir(path.join(repo, ".git"), { recursive: true });
  await mkdir(path.join(repo, "sub"), { recursive: true });
  await skill(path.join(root, "config", "skills"), "user-probe");
  await skill(path.join(repo, ".claude", "skills"), "proj-probe");
  await skill(path.join(repo, "sub", ".claude", "skills"), "near-probe");
  await skill(path.join(botHome, "skills"), "bot-probe");
  for (const key of Object.keys(process.env)) {
    if (/^(ANTHROPIC|CLAUDE)|_proxy$/i.test(key)) vi.stubEnv(key, undefined);
  }
  vi.stubEnv("HOME", root);
  vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(root, "config"));
  vi.stubEnv("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

async function offered(
  skills?: string[] | "all", cwd = path.join(repo, "sub"),
  patch: Partial<ClaudeTurnRequest> = {}, keep = (name: string) => name.includes("probe"),
) {
  const request: ClaudeTurnRequest = {
    id: "probe", prompt: "unused", cwd, apiKey: "sk-fake", baseUrl: "http://127.0.0.1:1",
    botHome, ...(skills ? { skills } : {}), ...patch,
  };
  let close = () => {};
  const silent = (async function* () { await new Promise<void>(resolve => { close = resolve; }); })();
  const args = createSdkQueryArgs(request, silent as never);
  await applySkillPacks(args.options, request, {
    packsRoot: path.join(root, "packs"), userDir: path.join(root, "config", "skills"), botsRoot: path.join(root, "bots"), bundledRoot: path.join(root, "bundled"),
  });
  const running = query(args as never);
  try {
    const usage = await running.getContextUsage();
    return usage.skills?.skillFrontmatter.map(item => item.name).filter(keep).sort();
  } finally {
    close();
    running.close();
  }
}

describe.concurrent("skills the CLI actually offers", () => {
  it("by default: personal, project (including parents) and the bot's", async () => {
    expect(await offered()).toEqual(["bot:bot-probe", "near-probe", "personal:user-probe", "proj-probe"]);
  }, 30_000);
  it("with a list: only the chosen ones plus the bot's", async () => {
    expect(await offered(["proj-probe"])).toEqual(["bot:bot-probe", "proj-probe"]);
  }, 30_000);
  it("includes chosen personal skills under the plugin namespace", async () => {
    expect(await offered(["user-probe"])).toEqual(["bot:bot-probe", "personal:user-probe"]);
  }, 30_000);
  it("outside a repository: parents too, but not the home folder's own", async () => {
    expect(await offered(undefined, loose)).toEqual(["bot:bot-probe", "inner-probe", "outer-probe", "personal:user-probe"]);
  }, 30_000);
  it("the app's own scan lists the same project skills", async () => {
    const names = async (cwd: string) => (await scanSkills({ cwd }, { userDir: path.join(root, "none") })).map(item => item.name);
    expect(await names(path.join(repo, "sub"))).toEqual(["near-probe", "proj-probe"]);
    expect(await names(loose)).toEqual(["inner-probe", "outer-probe"]);
  });
  const chosen = { bundledSkills: ["debugging", "frontend-design"], botHome: undefined };
  const ours = (name: string) => name.includes("probe") || name.startsWith("botyard:");
  it("adds only the chosen bundled skills", async () => {
    expect(await offered(undefined, undefined, chosen, ours))
      .toEqual(["botyard:debugging", "botyard:frontend-design", "near-probe", "personal:user-probe", "proj-probe"]);
  }, 30_000);
  it("keeps chosen bundled skills next to a list", async () => {
    expect(await offered(["proj-probe"], undefined, chosen, ours)).toEqual(["botyard:debugging", "botyard:frontend-design", "proj-probe"]);
  }, 30_000);
  it("when off: no bundled skills either", async () => {
    expect(await offered([], undefined, chosen, ours)).toBeUndefined();
  }, 30_000);
  it("when off: none", async () => {
    expect(await offered([])).toBeUndefined();
  }, 30_000);
});
