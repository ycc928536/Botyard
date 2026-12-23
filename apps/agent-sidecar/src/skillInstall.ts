import { createHash } from "node:crypto";
import { chmod, cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

import type { SkillInstallProgress, SkillPlace, SkillRemovalCheck, SkillRemovalResult } from "@app/protocol";

import { downloadFile, inBatches, isCommit, isSkillId, OFFICIAL_REPOSITORY, readTree } from "./skillCatalog.js";
import { claudeSkillsDir } from "./skills.js";

export const RECORD_FILE = ".agentmatrix-source";
export const RECORD_LIMIT = 256 * 1024;
const MAX_FILES = 300;
const MAX_BYTES = 20 * 1024 * 1024;
const STAGE_PREFIX = ".skill-stage-";
/** Holds a skill while it is being removed; never swept, so an interrupted removal loses nothing. */
const REMOVAL_PREFIX = ".skill-remove-";
const STAGE_AGE_MS = 60 * 60_000;

export type InstallRecord = {
  version: 1;
  repository: typeof OFFICIAL_REPOSITORY;
  id: string;
  commit: string;
  installedAt: string;
  /** Relative path to SHA-256. */
  files: Record<string, string>;
};

/** The record counts only if it is complete and belongs to the folder it sits in. */
export function parseInstallRecord(text: string, dirName: string): InstallRecord | undefined {
  try {
    const record = JSON.parse(text) as InstallRecord;
    const { version, repository, id, commit, installedAt, files } = record;
    if (version === 1 && repository === OFFICIAL_REPOSITORY && isSkillId(id) && id === dirName && isCommit(commit) &&
        typeof installedAt === "string" && files && typeof files === "object" && !Array.isArray(files) &&
        Object.values(files).every(hash => typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash))) return record;
  } catch {
    // Not a record of ours.
  }
  return undefined;
}

const sha256 = (content: Buffer) => createHash("sha256").update(content).digest("hex");

function missing(error: NodeJS.ErrnoException): undefined {
  if (error.code !== "ENOENT") throw error;
  return undefined;
}

/** The `.claude` folder a place stands for, and the skills folder inside it. */
async function placeFolders(place: SkillPlace) {
  if (place?.scope === "user") {
    const skills = claudeSkillsDir();
    return { base: path.dirname(skills), skills };
  }
  if (place?.scope !== "project" || typeof place.cwd !== "string" || !path.isAbsolute(place.cwd)) throw new Error("请先关联项目");
  const base = path.join(await realpath(place.cwd), ".claude");
  return { base, skills: path.join(base, "skills") };
}

/** Writing through a linked folder could put files anywhere. */
async function realFolder(dir: string) {
  const info = await lstat(dir);
  if (!info.isDirectory()) throw new Error("技能目录不能是符号链接");
}

const busy = new Set<string>();

/** One install or removal at a time for each target. */
async function exclusively<T>(target: string, work: () => Promise<T>): Promise<T> {
  if (busy.has(target)) throw new Error("技能正在处理中");
  busy.add(target);
  try {
    return await work();
  } finally {
    busy.delete(target);
  }
}

type Job = { done: number; total: number; controller: AbortController; committed: boolean; finished: Promise<unknown> };
const jobs = new Map<string, Job>();

export function installProgress(jobId: string): SkillInstallProgress {
  const job = jobs.get(jobId);
  return job ? { done: job.done, total: job.total } : null;
}

/** False when there is nothing left to stop. */
export function cancelInstall(jobId: string): boolean {
  const job = jobs.get(jobId);
  if (!job || job.committed) return false;
  job.controller.abort();
  return true;
}

/** Stops every install and waits until each has cleaned up. */
export async function cancelAllInstalls(): Promise<void> {
  for (const jobId of jobs.keys()) cancelInstall(jobId);
  await Promise.allSettled([...jobs.values()].map(job => job.finished));
}

/** Stage folders left by an app that quit mid-install. */
async function sweepStages(base: string) {
  for (const name of await readdir(base)) {
    if (!name.startsWith(STAGE_PREFIX) || !/^[A-Za-z0-9]{6}$/.test(name.slice(STAGE_PREFIX.length))) continue;
    const dir = path.join(base, name);
    const info = await lstat(dir).catch(missing);
    if (info?.isDirectory() && Date.now() - info.mtimeMs > STAGE_AGE_MS) await rm(dir, { recursive: true, force: true });
  }
}

type InstallInput = { jobId: string; id: string; commit: string; place: SkillPlace };

export function installSkill(input: InstallInput, options: { fetcher?: typeof fetch } = {}): Promise<{ path: string }> {
  const { jobId, id, commit, place } = input;
  if (typeof jobId !== "string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(jobId) || jobs.has(jobId) ||
      !isSkillId(id) || !isCommit(commit)) return Promise.reject(new Error("无效的技能操作"));
  // Registered before the first await, so a cancel can never arrive too early.
  const job: Job = { done: 0, total: 0, controller: new AbortController(), committed: false, finished: Promise.resolve() };
  jobs.set(jobId, job);
  const run = install(job, id, commit, place, options.fetcher)
    .catch(error => { throw job.controller.signal.aborted && !job.committed ? new Error("已取消安装") : error; })
    .finally(() => jobs.delete(jobId));
  job.finished = run;
  return run;
}

async function install(job: Job, id: string, commit: string, place: SkillPlace, fetcher?: typeof fetch) {
  const { base, skills } = await placeFolders(place);
  for (const dir of [base, skills]) {
    // Also succeeds, or fails, on a link; the check after it tells them apart from a real folder.
    await mkdir(dir, { recursive: true }).catch(() => undefined);
    await realFolder(dir);
  }
  const target = path.join(skills, id);
  const assertFree = async () => {
    if (await lstat(target).catch(missing)) throw new Error("已存在同名目录，请先检查本地技能");
  };

  return exclusively(target, async () => {
    await assertFree();
    await sweepStages(base);
    const { signal } = job.controller;
    signal.throwIfAborted();
    const files = (await readTree(commit, fetcher, signal)).get(id);
    if (!files) throw new Error("官方目录中没有这个技能");
    if (files.length > MAX_FILES || files.reduce((sum, file) => sum + file.size, 0) > MAX_BYTES) {
      throw new Error("技能超过大小上限（300 个文件、20 MB）");
    }
    job.total = files.length;

    // Beside the target's folder, so the final rename stays on one disk.
    const stage = await mkdtemp(path.join(base, STAGE_PREFIX));
    try {
      const hashes: Record<string, string> = {};
      const failed = new AbortController();
      const either = AbortSignal.any([signal, failed.signal]);
      await inBatches(files, async file => {
        const content = await downloadFile(commit, id, file, fetcher, either);
        either.throwIfAborted();
        const destination = path.join(stage, ...file.path.split("/"));
        await mkdir(path.dirname(destination), { recursive: true });
        await writeFile(destination, content, { flag: "wx" });
        await chmod(destination, file.executable ? 0o755 : 0o644);
        hashes[file.path] = sha256(content);
        job.done++;
      }, () => failed.abort());

      const record: InstallRecord = { version: 1, repository: OFFICIAL_REPOSITORY, id, commit, installedAt: new Date().toISOString(), files: hashes };
      await writeFile(path.join(stage, RECORD_FILE), JSON.stringify(record, null, 2), { flag: "wx" });
      await chmod(stage, 0o755);
      await assertFree();
      signal.throwIfAborted();
      job.committed = true;
      await rename(stage, target);
      return { path: path.join(target, "SKILL.md") };
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  });
}

const notFromMarket = () => new Error("只能卸载从市场安装的技能");

/** The record of the skill in `dir`, or an error: nothing else may be removed. */
async function installedRecord(dir: string, id: string): Promise<InstallRecord> {
  const marker = path.join(dir, RECORD_FILE);
  const folder = await lstat(dir).catch(missing);
  const info = folder?.isDirectory() ? await lstat(marker).catch(missing) : undefined;
  const record = info?.isFile() && info.size <= RECORD_LIMIT ? parseInstallRecord(await readFile(marker, "utf8"), id) : undefined;
  if (!record) throw notFromMarket();
  return record;
}

/** Files changed, added or missing since the install. Links are reported, never followed. */
async function changedFiles(dir: string, record: InstallRecord): Promise<string[]> {
  const unseen = new Map(Object.entries(record.files));
  const changed: string[] = [];
  const walk = async (parts: string[]): Promise<void> => {
    for (const entry of await readdir(path.join(dir, ...parts), { withFileTypes: true })) {
      const relative = [...parts, entry.name].join("/");
      if (entry.isDirectory()) { await walk([...parts, entry.name]); continue; }
      if (relative === RECORD_FILE) continue;
      const hash = unseen.get(relative);
      unseen.delete(relative);
      // Python writes these while running a skill; anything else in that folder is the user's.
      if (hash === undefined && parts.at(-1) === "__pycache__" && /\.py[co]$/.test(entry.name)) continue;
      if (!entry.isFile() || hash !== sha256(await readFile(path.join(dir, relative)))) changed.push(relative);
    }
  };
  await walk([]);
  return [...changed, ...unseen.keys()].sort();
}

async function removalTarget(id: string, place: SkillPlace) {
  if (!isSkillId(id)) throw new Error("无效的技能操作");
  const { base, skills } = await placeFolders(place);
  for (const dir of [base, skills]) await realFolder(dir).catch(error => { throw error.code === "ENOENT" ? notFromMarket() : error; });
  return { base, target: path.join(skills, id) };
}

export async function checkRemoval(id: string, place: SkillPlace): Promise<SkillRemovalCheck> {
  const { target } = await removalTarget(id, place);
  return exclusively(target, async () => ({ changed: await changedFiles(target, await installedRecord(target, id)) }));
}

/** A new, empty backup folder; two removals in the same second get numbered. */
async function backupFolder(root: string, id: string) {
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, "0");
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  await mkdir(root, { recursive: true });
  for (let number = 1; ; number++) {
    const dir = path.join(root, `${id}-${stamp}${number > 1 ? `-${number}` : ""}`);
    try {
      await mkdir(dir);
      return dir;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}

/** Fills the empty `backup` with `from`, which stays whole until the backup is complete. */
async function moveToBackup(from: string, backup: string) {
  try {
    await rename(from, backup);
  } catch (error) {
    try {
      if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
      await cp(from, backup, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
    } catch (failure) {
      await rm(backup, { recursive: true, force: true });
      throw failure;
    }
    await rm(from, { recursive: true, force: true });
  }
}

export async function removeSkill(id: string, place: SkillPlace, options: { removedRoot?: string } = {}): Promise<SkillRemovalResult> {
  const { base, target } = await removalTarget(id, place);
  return exclusively(target, async () => {
    await installedRecord(target, id);
    const holding = await mkdtemp(path.join(base, REMOVAL_PREFIX));
    const held = path.join(holding, id);
    try {
      // Moved aside before comparing, so nothing can change between the comparison and the removal.
      await rename(target, held);
      try {
        if (!(await changedFiles(held, await installedRecord(held, id))).length) {
          await rm(held, { recursive: true, force: true });
          return {};
        }
        const backup = await backupFolder(options.removedRoot ?? path.join(homedir(), ".agentmatrix", "removed-skills"), id);
        await moveToBackup(held, backup);
        return { backup };
      } catch (error) {
        if (await lstat(held).catch(missing)) {
          await rename(held, target).catch(() => {
            throw new Error(`卸载失败，技能内容保留在 ${held}`);
          });
        }
        throw error;
      }
    } finally {
      // Only ever removes the folder once it is empty.
      await rmdir(holding).catch(() => undefined);
    }
  });
}
