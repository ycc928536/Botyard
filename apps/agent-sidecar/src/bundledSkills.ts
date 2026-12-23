import { createHash, randomUUID } from "node:crypto";
import { copyFile, lstat, mkdir, readdir, readFile, rename, rm, utimes } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { BundledSkillsManifest } from "@app/protocol";

const DAMAGED = "自带技能文件不完整，请重新安装 Botyard";
const UNUSED_MS = 7 * 86_400_000;

/** Where the skills ship: beside src/, dist/ and the installed app's bundle alike. */
export function bundledSkillsSource() {
  return fileURLToPath(new URL("../skills", import.meta.url));
}

const defaultTarget = () => path.join(homedir(), ".agentmatrix", "bundled-skills");

/** True when `file` is a real file with the expected content, never a link to one. */
async function matches(file: string, hash: string) {
  try {
    return (await lstat(file)).isFile() && createHash("sha256").update(await readFile(file)).digest("hex") === hash;
  } catch {
    return false;
  }
}

type Files = [relative: string, hash: string][];

async function complete(dir: string, files: Files) {
  if (!(await lstat(dir).then(found => found.isDirectory(), () => false))) return false;
  return (await Promise.all(files.map(([file, hash]) => matches(path.join(dir, file), hash)))).every(Boolean);
}

/** Puts a fresh copy at `dest` with one rename. Another process doing the same is not an error. */
async function copySkill(source: string, dest: string, files: Files) {
  const temporary = `${dest}.${randomUUID()}.tmp`;
  try {
    for (const [file] of files) {
      await mkdir(path.dirname(path.join(temporary, file)), { recursive: true });
      await copyFile(path.join(source, file), path.join(temporary, file));
    }
    for (let attempt = 0; ; attempt++) {
      await rm(dest, { recursive: true, force: true });
      try {
        return await rename(temporary, dest);
      } catch (error) {
        if (await complete(dest, files)) return;
        if (attempt >= 2) throw error;
      }
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

const copying = new Map<string, Promise<void>>();

/** One check-and-copy at a time per folder within this process. */
function ensureCopy(source: string, dest: string, files: Files) {
  const next = (copying.get(dest) ?? Promise.resolve()).catch(() => {}).then(async () => {
    if (!(await complete(dest, files))) await copySkill(source, dest, files);
  });
  copying.set(dest, next);
  return next.finally(() => { if (copying.get(dest) === next) copying.delete(dest); });
}

/** Copies the chosen skills out of the app, so a run can never change what was shipped. */
export async function prepareBundledSkills(
  ids: string[],
  deps: { sourceDir?: string; targetRoot?: string } = {},
): Promise<{ version: string; dirs: Record<string, string> }> {
  const source = deps.sourceDir ?? bundledSkillsSource();
  let manifest: BundledSkillsManifest;
  try {
    manifest = JSON.parse(await readFile(path.join(source, "manifest.json"), "utf8"));
  } catch {
    throw new Error(DAMAGED);
  }
  const listed = Object.entries(manifest.files ?? {});
  const skills = [...new Set(ids)].map(id => ({
    id,
    files: listed.filter(([file]) => file.startsWith(`${id}/`)).map(([file, hash]): [string, string] => [file.slice(id.length + 1), hash]),
  }));
  // Check every source file before writing anything.
  for (const { id, files } of skills) {
    if (!files.length || !(await complete(path.join(source, id), files))) throw new Error(DAMAGED);
  }
  const versionDir = path.join(deps.targetRoot ?? defaultTarget(), manifest.version);
  await mkdir(versionDir, { recursive: true });
  const now = new Date();
  // Marked as used before copying, so another process's cleanup leaves it alone.
  await utimes(versionDir, now, now);
  await Promise.all(skills.map(({ id, files }) => ensureCopy(path.join(source, id), path.join(versionDir, id), files)));
  await utimes(versionDir, now, now);
  return { version: manifest.version, dirs: Object.fromEntries(skills.map(({ id }) => [id, path.join(versionDir, id)])) };
}

/** Drops copies of earlier versions that no session has used for a week. */
export async function cleanBundledSkills(keepVersions: string[], targetRoot = defaultTarget()): Promise<void> {
  const entries = await readdir(targetRoot, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^[0-9a-f]{12}$/.test(entry.name) || keepVersions.includes(entry.name)) continue;
    const dir = path.join(targetRoot, entry.name);
    const used = await lstat(dir).then(found => found.mtimeMs, () => Date.now());
    if (Date.now() - used > UNUSED_MS) await rm(dir, { recursive: true, force: true });
  }
}
