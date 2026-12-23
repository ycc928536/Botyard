import { createHash } from "node:crypto";
import { access, chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { BUNDLED_SKILL_IDS } from "@app/protocol";

import { bundledSkillsSource, cleanBundledSkills, prepareBundledSkills } from "./bundledSkills.js";

let root: string, sourceDir: string, targetRoot: string;
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const version = "0123456789ab";
const contents: Record<string, string> = {
  "debugging/SKILL.md": "debug", "xlsx/SKILL.md": "sheet", "xlsx/scripts/run.py": "print(1)", "pdf/SKILL.md": "pdf",
};

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "botyard-bundled-"));
  sourceDir = path.join(root, "source");
  targetRoot = path.join(root, "target");
  for (const [file, text] of Object.entries(contents)) {
    await mkdir(path.dirname(path.join(sourceDir, file)), { recursive: true });
    await writeFile(path.join(sourceDir, file), text);
  }
  await chmod(path.join(sourceDir, "xlsx/scripts/run.py"), 0o755);
  const files = Object.fromEntries(Object.entries(contents).map(([file, text]) => [file, sha(text)]));
  await writeFile(path.join(sourceDir, "manifest.json"), JSON.stringify({ version, files }));
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const prepare = (ids = ["debugging", "xlsx"]) => prepareBundledSkills(ids, { sourceDir, targetRoot });
const copied = (file: string) => path.join(targetRoot, version, file);
const exists = (file: string) => access(file).then(() => true, () => false);

describe("prepareBundledSkills", () => {
  it("copies only the chosen skills under the content version", async () => {
    expect(await prepare()).toEqual({ version, dirs: { debugging: copied("debugging"), xlsx: copied("xlsx") } });
    expect(await readFile(copied("xlsx/scripts/run.py"), "utf8")).toBe("print(1)");
    expect((await stat(copied("xlsx/scripts/run.py"))).mode & 0o111).not.toBe(0);
    expect((await readdir(path.join(targetRoot, version))).sort()).toEqual(["debugging", "xlsx"]);
  });

  it("restores changed and deleted files", async () => {
    await prepare();
    await writeFile(copied("debugging/SKILL.md"), "tampered");
    await rm(copied("xlsx/scripts/run.py"));
    await prepare();
    expect(await readFile(copied("debugging/SKILL.md"), "utf8")).toBe("debug");
    expect(await readFile(copied("xlsx/scripts/run.py"), "utf8")).toBe("print(1)");
  });

  it("does not copy again because of added cache files", async () => {
    await prepare();
    await mkdir(copied("xlsx/scripts/__pycache__"));
    await writeFile(copied("xlsx/scripts/__pycache__/run.pyc"), "x");
    await prepare();
    expect(await exists(copied("xlsx/scripts/__pycache__/run.pyc"))).toBe(true);
  });

  it("stays complete under concurrent calls and leaves nothing temporary", async () => {
    await Promise.all(Array.from({ length: 20 }, () => prepare()));
    expect((await readdir(path.join(targetRoot, version))).sort()).toEqual(["debugging", "xlsx"]);
    expect((await readdir(path.join(targetRoot, version, "xlsx"))).sort()).toEqual(["SKILL.md", "scripts"]);
    expect(await readFile(copied("xlsx/SKILL.md"), "utf8")).toBe("sheet");
  });

  it.each([
    ["a changed source file", () => writeFile(path.join(sourceDir, "xlsx/SKILL.md"), "other")],
    ["a missing source file", () => rm(path.join(sourceDir, "xlsx/scripts/run.py"))],
    ["a skill the manifest does not list", () => writeFile(path.join(sourceDir, "manifest.json"), JSON.stringify({ version, files: {} }))],
    ["no manifest", () => rm(path.join(sourceDir, "manifest.json"))],
  ])("refuses %s and copies nothing", async (_label, damage) => {
    await damage();
    await expect(prepare()).rejects.toThrow("自带技能文件不完整，请重新安装 Botyard");
    expect(await exists(targetRoot)).toBe(false);
  });

  it("marks the version as used each time", async () => {
    await prepare();
    const old = new Date(Date.now() - 30 * 86_400_000);
    await utimes(path.join(targetRoot, version), old, old);
    await prepare();
    expect((await stat(path.join(targetRoot, version))).mtimeMs).toBeGreaterThan(Date.now() - 60_000);
  });
});

describe("cleanBundledSkills", () => {
  it("removes only old version folders that are not kept, without following links", async () => {
    const old = new Date(Date.now() - 8 * 86_400_000);
    const make = async (name: string, age?: Date) => {
      const dir = path.join(targetRoot, name);
      await mkdir(dir, { recursive: true });
      if (age) await utimes(dir, age, age);
    };
    await make("aaaaaaaaaaaa", old);
    await make("bbbbbbbbbbbb", old);
    await make("cccccccccccc");
    await make("not-a-version", old);
    const outside = path.join(root, "outside");
    await mkdir(outside);
    await writeFile(path.join(outside, "keep"), "x");
    await utimes(outside, old, old);
    await symlink(outside, path.join(targetRoot, "dddddddddddd"));
    await cleanBundledSkills(["bbbbbbbbbbbb"], targetRoot);
    expect((await readdir(targetRoot)).sort()).toEqual(["bbbbbbbbbbbb", "cccccccccccc", "dddddddddddd", "not-a-version"]);
    expect(await exists(path.join(outside, "keep"))).toBe(true);
  });

  it("is fine when there is nothing yet", async () => {
    await expect(cleanBundledSkills([], path.join(root, "none"))).resolves.toBeUndefined();
  });
});

it("finds the shipped skills next to the sidecar", async () => {
  expect(await exists(path.join(bundledSkillsSource(), "catalog.json"))).toBe(true);
});

it("can prepare every shipped skill", async () => {
  const target = await mkdtemp(path.join(tmpdir(), "botyard-shipped-"));
  try {
    const { dirs } = await prepareBundledSkills([...BUNDLED_SKILL_IDS], { targetRoot: target });
    expect(Object.keys(dirs)).toEqual(BUNDLED_SKILL_IDS);
  } finally {
    await rm(target, { recursive: true, force: true });
  }
});
