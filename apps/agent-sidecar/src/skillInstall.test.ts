import { createHash, randomUUID } from "node:crypto";
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { COMMIT, fakeGitHub, type FakeFile, skillMd } from "./fakeGitHub.testHelper.js";
import { cancelInstall, checkRemoval, installProgress, installSkill, parseInstallRecord, RECORD_FILE, removeSkill } from "./skillInstall.js";

// Real calls, watched so a test can make one of them fail.
vi.mock("node:fs/promises", async original => {
  const actual = await original<typeof import("node:fs/promises")>();
  return { ...actual, rename: vi.fn(actual.rename), cp: vi.fn(actual.cp) };
});

let root: string;
let cwd: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "botyard-install-")));
  cwd = path.join(root, "project");
  await mkdir(cwd);
  process.env.CLAUDE_CONFIG_DIR = path.join(root, "config");
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const files = {
  "skills/pdf/SKILL.md": skillMd("pdf"),
  "skills/pdf/scripts/run.sh": { content: "#!/bin/sh", mode: "100755" },
  "skills/pdf/data/a.txt": "a"
};
const project = () => ({ scope: "project" as const, cwd });
const input = (more: object = {}) => ({ jobId: randomUUID(), id: "pdf", commit: COMMIT, place: project(), ...more });
const target = () => path.join(cwd, ".claude", "skills", "pdf");
const leftovers = async (base = path.join(cwd, ".claude")) => (await readdir(base).catch(() => [])).filter(name => name.startsWith(".skill-"));
const exists = (file: string) => lstat(file).then(() => true, () => false);
const gate = () => {
  let open!: () => void;
  const wait = new Promise<void>(resolve => { open = resolve; });
  return { wait, open };
};
/** Holds every download until opened, and gives up when the install is cancelled. */
function held(extra: Record<string, FakeFile | string> = files) {
  const started = gate();
  const release = gate();
  const github = fakeGitHub(extra, { before: (_, signal) => {
    started.open();
    return Promise.race([release.wait, new Promise<void>((_, reject) => {
      if (signal.aborted) reject(signal.reason);
      signal.addEventListener("abort", () => reject(signal.reason));
    })]);
  } });
  return { ...github, started: started.wait, release: release.open };
}

describe("installSkill", () => {
  it("installs exactly the files of the given commit and records them", async () => {
    const { fetcher, urls } = fakeGitHub(files);
    await expect(installSkill(input(), { fetcher })).resolves.toEqual({ path: path.join(target(), "SKILL.md") });
    expect(await readFile(path.join(target(), "data", "a.txt"), "utf8")).toBe("a");
    expect((await stat(path.join(target(), "scripts", "run.sh"))).mode & 0o111).toBeTruthy();
    expect((await stat(path.join(target(), "data", "a.txt"))).mode & 0o111).toBe(0);
    const record = JSON.parse(await readFile(path.join(target(), RECORD_FILE), "utf8"));
    expect(record).toMatchObject({ version: 1, repository: "anthropics/skills", id: "pdf", commit: COMMIT });
    expect(Object.keys(record.files).sort()).toEqual(["SKILL.md", "data/a.txt", "scripts/run.sh"]);
    expect(record.files["data/a.txt"]).toBe(createHash("sha256").update("a").digest("hex"));
    expect(await leftovers()).toEqual([]);
    expect(urls.some(url => url.includes("commits/main"))).toBe(false);
  });

  it("installs for the user under the Claude folder", async () => {
    const result = await installSkill(input({ place: { scope: "user" } }), { fetcher: fakeGitHub(files).fetcher });
    expect(result.path).toBe(path.join(root, "config", "skills", "pdf", "SKILL.md"));
  });

  it.each<[string, object, string]>([
    ["an unsafe id", { id: "../x" }, "无效的技能操作"],
    ["a branch name", { commit: "main" }, "无效的技能操作"],
    ["a job id that is not a UUID", { jobId: "1" }, "无效的技能操作"],
    ["a relative project", { place: { scope: "project", cwd: "rel" } }, "请先关联项目"],
    ["a skill the commit does not have", { id: "docx" }, "官方目录中没有这个技能"]
  ])("rejects %s", async (_, more, message) => {
    await expect(installSkill(input(more), { fetcher: fakeGitHub(files).fetcher })).rejects.toThrow(message);
  });

  it.each<[string, Record<string, FakeFile | string>]>([
    ["301 files", Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`skills/pdf/${i}`, "x"]))],
    ["more than 20 MB", { "skills/pdf/big": { size: 20 * 1024 * 1024 } }]
  ])("rejects %s before downloading", async (_, extra) => {
    const { fetcher, urls } = fakeGitHub({ "skills/pdf/SKILL.md": "x", ...extra });
    await expect(installSkill(input(), { fetcher })).rejects.toThrow("技能超过大小上限");
    expect(urls.filter(url => url.includes("raw."))).toEqual([]);
  });

  it.each<[string, () => Promise<unknown>]>([
    ["a file", () => writeFile(target(), "mine")],
    ["a folder", () => mkdir(target())],
    ["a folder without SKILL.md", async () => { await mkdir(target()); await writeFile(path.join(target(), "mine"), "m"); }],
    ["a broken link", () => symlink(path.join(root, "nowhere"), target())]
  ])("never overwrites %s", async (_, occupy) => {
    await mkdir(path.dirname(target()), { recursive: true });
    await occupy();
    const before = await lstat(target());
    await expect(installSkill(input(), { fetcher: fakeGitHub(files).fetcher })).rejects.toThrow("已存在同名目录，请先检查本地技能");
    expect((await lstat(target())).ino).toBe(before.ino);
    expect(await leftovers()).toEqual([]);
  });

  it("refuses a folder that appeared during the download", async () => {
    const github = fakeGitHub(files, { before: async () => { await mkdir(target(), { recursive: true }); } });
    await expect(installSkill(input(), { fetcher: github.fetcher })).rejects.toThrow("已存在同名目录");
    expect(await readdir(target())).toEqual([]);
    expect(await leftovers()).toEqual([]);
  });

  it.each([".claude", ".claude/skills"])("refuses a linked %s", async link => {
    await mkdir(path.join(cwd, path.dirname(link)), { recursive: true });
    await mkdir(path.join(root, "elsewhere"));
    await symlink(path.join(root, "elsewhere"), path.join(cwd, link));
    await expect(installSkill(input(), { fetcher: fakeGitHub(files).fetcher })).rejects.toThrow("技能目录不能是符号链接");
    expect(await readdir(path.join(root, "elsewhere"))).toEqual([]);
  });

  it("leaves nothing behind when one file does not verify, and stops the others", async () => {
    const aborted: boolean[] = [];
    const github = fakeGitHub({ ...files, "skills/pdf/data/a.txt": { content: "a", served: "b" } }, {
      before: (file, signal) => file.endsWith("a.txt") ? undefined : new Promise<void>((_, reject) => {
        signal.addEventListener("abort", () => { aborted.push(true); reject(signal.reason); });
      })
    });
    await expect(installSkill(input(), { fetcher: github.fetcher })).rejects.toThrow("data/a.txt 校验失败");
    expect(aborted.length).toBe(2);
    expect(await exists(target())).toBe(false);
    expect(await leftovers()).toEqual([]);
  });

  it("handles one install per place at a time", async () => {
    const first = held();
    const running = installSkill(input(), { fetcher: first.fetcher });
    await first.started;
    await expect(installSkill(input(), { fetcher: fakeGitHub(files).fetcher })).rejects.toThrow("技能正在处理中");
    first.release();
    await running;
    await rm(target(), { recursive: true });
    await installSkill(input(), { fetcher: fakeGitHub(files).fetcher });
  });

  it("downloads at most six files at once", async () => {
    let active = 0;
    let most = 0;
    const many = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`skills/pdf/${i}`, "x"]));
    const github = fakeGitHub({ ...many, "skills/pdf/SKILL.md": "x" }, { before: async () => {
      most = Math.max(most, ++active);
      await new Promise(resolve => setTimeout(resolve, 2));
      active--;
    } });
    await installSkill(input(), { fetcher: github.fetcher });
    expect(most).toBe(6);
  });
});

describe("progress and cancel", () => {
  it("reports progress while downloading", async () => {
    const github = held();
    const request = input();
    const running = installSkill(request, { fetcher: github.fetcher });
    await github.started;
    expect(installProgress(request.jobId)).toEqual({ done: 0, total: 3 });
    github.release();
    await running;
    expect(installProgress(request.jobId)).toBeNull();
  });

  it("cancels without leaving anything", async () => {
    const github = held();
    const request = input();
    const running = installSkill(request, { fetcher: github.fetcher });
    await github.started;
    expect(cancelInstall(request.jobId)).toBe(true);
    await expect(running).rejects.toThrow("已取消安装");
    expect(await exists(target())).toBe(false);
    expect(await leftovers()).toEqual([]);
    expect(cancelInstall(request.jobId)).toBe(false);
  });

  it("cancels before the first request has been answered", async () => {
    const request = input();
    const running = installSkill(request, { fetcher: fakeGitHub(files).fetcher });
    expect(cancelInstall(request.jobId)).toBe(true);
    await expect(running).rejects.toThrow("已取消安装");
    expect(await exists(target())).toBe(false);
  });

  it("ignores a cancel once the skill is in place", async () => {
    const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    const request = input();
    let cancelled: boolean | undefined;
    vi.mocked(rename).mockImplementationOnce(async (from, to) => {
      await actual.rename(from, to);
      cancelled = cancelInstall(request.jobId);
    });
    await expect(installSkill(request, { fetcher: fakeGitHub(files).fetcher })).resolves.toEqual({ path: path.join(target(), "SKILL.md") });
    expect(cancelled).toBe(false);
  });

  it("removes only old stage folders of its own", async () => {
    const base = path.join(cwd, ".claude");
    const hourAgo = new Date(Date.now() - 2 * 60 * 60_000);
    for (const name of [".skill-stage-oldOld", ".skill-stage-newNew", ".skill-stage-keep-this", ".skill-remove-oldOld"]) {
      await mkdir(path.join(base, name), { recursive: true });
      if (name !== ".skill-stage-newNew") await utimes(path.join(base, name), hourAgo, hourAgo);
    }
    await writeFile(path.join(base, ".skill-stage-aaFile"), "");
    await utimes(path.join(base, ".skill-stage-aaFile"), hourAgo, hourAgo);
    await installSkill(input(), { fetcher: fakeGitHub(files).fetcher });
    expect((await leftovers()).sort()).toEqual([".skill-remove-oldOld", ".skill-stage-aaFile", ".skill-stage-keep-this", ".skill-stage-newNew"]);
  });
});

describe("parseInstallRecord", () => {
  const record = { version: 1, repository: "anthropics/skills", id: "pdf", commit: COMMIT, installedAt: "2026-12-22T00:00:00.000Z", files: { "SKILL.md": "0".repeat(64) } };
  it("accepts only its own well formed record", () => {
    expect(parseInstallRecord(JSON.stringify(record), "pdf")).toEqual(record);
    for (const bad of [{ version: 2 }, { repository: "other/repo" }, { id: "docx" }, { commit: "main" }, { installedAt: 1 }, { files: [] }, { files: { a: "short" } }]) {
      expect(parseInstallRecord(JSON.stringify({ ...record, ...bad }), "pdf")).toBeUndefined();
    }
    expect(parseInstallRecord("anthropics/skills", "pdf")).toBeUndefined();
    expect(parseInstallRecord("null", "pdf")).toBeUndefined();
  });
});

describe("checkRemoval and removeSkill", () => {
  const removedRoot = () => path.join(root, "removed");
  const remove = () => removeSkill("pdf", project(), { removedRoot: removedRoot() });
  const install = () => installSkill(input(), { fetcher: fakeGitHub(files).fetcher });
  const backups = () => readdir(removedRoot()).catch(() => []);

  it("deletes an untouched skill, ignoring what Python cached", async () => {
    await install();
    await mkdir(path.join(target(), "scripts", "__pycache__"));
    await writeFile(path.join(target(), "scripts", "__pycache__", "run.cpython-312.pyc"), "x");
    await expect(checkRemoval("pdf", project())).resolves.toEqual({ changed: [] });
    await expect(remove()).resolves.toEqual({});
    expect(await exists(target())).toBe(false);
    expect(await backups()).toEqual([]);
    expect(await leftovers()).toEqual([]);
  });

  it("moves a changed skill to a backup and says where", async () => {
    await install();
    await writeFile(path.join(target(), "data", "a.txt"), "mine");
    await writeFile(path.join(target(), "new.txt"), "n");
    await mkdir(path.join(target(), "__pycache__"));
    await writeFile(path.join(target(), "__pycache__", "notes.txt"), "n");
    await rm(path.join(target(), "scripts", "run.sh"));
    await writeFile(path.join(root, "outside"), "secret");
    await symlink(path.join(root, "outside"), path.join(target(), "link"));
    await expect(checkRemoval("pdf", project())).resolves
      .toEqual({ changed: ["__pycache__/notes.txt", "data/a.txt", "link", "new.txt", "scripts/run.sh"] });
    const { backup } = await remove();
    expect(path.dirname(backup!)).toBe(removedRoot());
    expect(path.basename(backup!)).toMatch(/^pdf-\d{8}-\d{6}$/);
    expect(await readFile(path.join(backup!, "data", "a.txt"), "utf8")).toBe("mine");
    expect((await lstat(path.join(backup!, "link"))).isSymbolicLink()).toBe(true);
    expect(await exists(target())).toBe(false);
    expect(await leftovers()).toEqual([]);
  });

  it("numbers backups made in the same second", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 22, 9, 5, 7));
    try {
      for (let i = 0; i < 2; i++) {
        await install();
        await writeFile(path.join(target(), "new.txt"), "n");
        await remove();
      }
      expect((await backups()).sort()).toEqual(["pdf-20261222-090507", "pdf-20261222-090507-2"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("backs up a change made after the check", async () => {
    await install();
    await expect(checkRemoval("pdf", project())).resolves.toEqual({ changed: [] });
    await writeFile(path.join(target(), "data", "a.txt"), "late");
    const { backup } = await remove();
    expect(await readFile(path.join(backup!, "data", "a.txt"), "utf8")).toBe("late");
  });

  /** The rename into the backup folder fails the way it does across disks. */
  async function acrossDisks() {
    const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (String(to).startsWith(removedRoot())) throw Object.assign(new Error("cross-device"), { code: "EXDEV" });
      return actual.rename(from, to);
    });
    return () => vi.mocked(rename).mockImplementation(actual.rename);
  }

  it("copies to a backup on another disk before deleting", async () => {
    await install();
    await writeFile(path.join(target(), "data", "a.txt"), "mine");
    const restore = await acrossDisks();
    try {
      const { backup } = await remove();
      expect(await readFile(path.join(backup!, "data", "a.txt"), "utf8")).toBe("mine");
      expect(await exists(target())).toBe(false);
      expect(await leftovers()).toEqual([]);
    } finally {
      restore();
    }
  });

  it("puts the skill back when the copy fails", async () => {
    await install();
    await writeFile(path.join(target(), "data", "a.txt"), "mine");
    const restore = await acrossDisks();
    vi.mocked(cp).mockRejectedValueOnce(new Error("disk full"));
    try {
      await expect(remove()).rejects.toThrow("disk full");
      expect(await readFile(path.join(target(), "data", "a.txt"), "utf8")).toBe("mine");
      expect(await backups()).toEqual([]);
      expect(await leftovers()).toEqual([]);
    } finally {
      restore();
    }
  });

  it.each<[string, () => Promise<unknown>]>([
    ["no record", () => rm(path.join(target(), RECORD_FILE))],
    ["the old plain record", () => writeFile(path.join(target(), RECORD_FILE), "anthropics/skills")],
    ["another folder's record", async () => {
      const file = path.join(target(), RECORD_FILE);
      await writeFile(file, (await readFile(file, "utf8")).replace('"id": "pdf"', '"id": "docx"'));
    }],
    ["a linked target", async () => {
      await rename(target(), path.join(root, "real"));
      await symlink(path.join(root, "real"), target());
    }]
  ])("refuses a skill with %s", async (_, spoil) => {
    await install();
    await spoil();
    const before = await lstat(target());
    await expect(checkRemoval("pdf", project())).rejects.toThrow("只能卸载从市场安装的技能");
    await expect(remove()).rejects.toThrow("只能卸载从市场安装的技能");
    expect((await lstat(target())).ino).toBe(before.ino);
    expect(await leftovers()).toEqual([]);
  });

  it("refuses bad ids, missing skills and a target being installed", async () => {
    await expect(removeSkill("../x", project())).rejects.toThrow("无效的技能操作");
    await expect(remove()).rejects.toThrow("只能卸载从市场安装的技能");
    const github = held();
    const running = installSkill(input(), { fetcher: github.fetcher });
    await github.started;
    await expect(remove()).rejects.toThrow("技能正在处理中");
    github.release();
    await running;
  });
});
