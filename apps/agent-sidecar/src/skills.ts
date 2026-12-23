import { lstat, open, readdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

import type { ListSkillsPayload, SkillInfo } from "@app/protocol";

import { resolveBotHome } from "./botMcp.js";
import { parseInstallRecord, RECORD_FILE, RECORD_LIMIT } from "./skillInstall.js";

const READ_LIMIT = 64 * 1024;

type Scanned = Pick<SkillInfo, "name" | "description" | "path" | "problem">;

/** Reads `name` and `description` from the frontmatter; only what listing a skill needs. */
export function parseSkill(text: string, dirName: string): { name: string; description: string } {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const fields: Record<string, string> = {};
  const end = lines[0]?.trim() === "---" ? lines.findIndex((line, index) => index > 0 && line.trim() === "---") : -1;
  for (let index = 1; index < end; index++) {
    const match = /^(name|description):\s*(.*)$/.exec(lines[index]!);
    if (!match) continue;
    const [, key, raw] = match;
    const block = /^([>|])[+-]?$/.exec(raw!.trim());
    const continued: string[] = [];
    while (index + 1 < end && (/^\s/.test(lines[index + 1]!) || (block && !lines[index + 1]!.trim()))) {
      continued.push(lines[++index]!.trim());
    }
    fields[key!] = block
      ? continued.join(block[1] === "|" ? "\n" : " ").trim()
      : unquote([raw!.trim(), ...continued].join(" ").trim());
  }
  return { name: fields.name || dirName, description: fields.description ?? "" };
}

function unquote(value: string) {
  if (value.length < 2) return value;
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replaceAll("''", "'");
  if (value.startsWith("\"") && value.endsWith("\"")) return value.slice(1, -1).replace(/\\(["\\])/g, "$1");
  return value;
}

export function claudeSkillsDir(): string {
  return path.join(process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), ".claude"), "skills");
}

async function head(file: string) {
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.alloc(READ_LIMIT);
    const { bytesRead } = await handle.read(buffer, 0, READ_LIMIT, 0);
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** Skills directly inside `dir`, sorted by folder. One bad entry never hides the others. */
export async function scanSkillDir(dir: string): Promise<Scanned[]> {
  const entries = await readdir(dir).catch(() => [] as string[]);
  const found = await Promise.all(entries.sort().map(async (entry): Promise<Scanned[]> => {
    const file = path.join(dir, entry, "SKILL.md");
    // stat follows links: a broken link or a folder without SKILL.md is simply not a skill.
    if (!(await stat(file).then(info => info.isFile(), () => false))) return [];
    try {
      const { name, description } = parseSkill(await head(file), entry);
      const marker = path.join(dir, entry, RECORD_FILE);
      const info = await lstat(marker).catch(() => undefined);
      const record = info?.isFile() && info.size <= RECORD_LIMIT
        ? parseInstallRecord(await readFile(marker, "utf8").catch(() => ""), entry)
        : undefined;
      return [{ name, description, path: file, ...(record ? { repository: record.repository, commit: record.commit } : {}), ...(description ? {} : { problem: "missing_description" as const }) }];
    } catch {
      return [{ name: entry, description: "", path: file, problem: "unreadable" }];
    }
  }));
  return found.flat();
}

/**
 * The folders whose `.claude/skills` the CLI treats as the project's: the working directory and its
 * parents, up to the repository root, stopping short of the home folder.
 */
async function projectDirs(cwd: string, homeDir: string) {
  const levels: string[] = [];
  for (let dir = path.resolve(cwd); dir !== homeDir; dir = path.dirname(dir)) {
    levels.push(dir);
    if (path.dirname(dir) === dir || await stat(path.join(dir, ".git")).then(() => true, () => false)) break;
  }
  return levels;
}

export async function scanSkills(
  payload: ListSkillsPayload,
  options: { userDir?: string; botsRoot?: string; homeDir?: string } = {},
): Promise<SkillInfo[]> {
  const skills: SkillInfo[] = (await scanSkillDir(options.userDir ?? claudeSkillsDir()))
    .map(item => ({ ...item, source: "user" }));
  if (payload.cwd) {
    for (const level of await projectDirs(payload.cwd, options.homeDir ?? homedir())) {
      skills.push(...(await scanSkillDir(path.join(level, ".claude", "skills")))
        .map(item => ({ ...item, source: "project" as const })));
    }
  }
  for (const bot of payload.bots ?? []) {
    const home = await resolveBotHome(bot.home, options.botsRoot).catch(() => undefined);
    if (!home) continue;
    skills.push(...(await scanSkillDir(path.join(home, "skills")))
      .map(item => ({ ...item, source: "bot" as const, botId: bot.id, botName: bot.name })));
  }
  const seen = new Set<string>();
  const real = await Promise.all(skills.map(item => realpath(item.path).catch(() => item.path)));
  return skills.filter((_, index) => !seen.has(real[index]!) && !!seen.add(real[index]!));
}
