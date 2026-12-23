import { createHash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { BUNDLED_SKILL_IDS, type BundledSkillEntry, type BundledSkillsManifest } from "@app/protocol";

import { parseSkill } from "./skills.js";

const root = fileURLToPath(new URL("../skills", import.meta.url));
const json = async <T>(name: string) => JSON.parse(await readFile(path.join(root, name), "utf8")) as T;
const METHODS = BUNDLED_SKILL_IDS.slice(0, 6);

async function walk(dir: string, prefix = ""): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const relative = prefix + entry.name;
    expect(entry.isSymbolicLink(), relative).toBe(false);
    expect(["__pycache__", ".DS_Store"], relative).not.toContain(entry.name);
    if (entry.isDirectory()) found.push(...await walk(path.join(dir, entry.name), relative + "/"));
    else found.push(relative);
  }
  return found;
}

describe("bundled skill files", () => {
  it("has a catalog entry for each id, in order", async () => {
    const catalog = await json<BundledSkillEntry[]>("catalog.json");
    expect(catalog.map(entry => entry.id)).toEqual(BUNDLED_SKILL_IDS);
    for (const entry of catalog) {
      expect(entry.title.trim() && entry.summary.trim() && entry.source.trim() && entry.license.trim(), entry.id).toBeTruthy();
      expect(entry.kind).toBe(METHODS.includes(entry.id) ? "method" : "tool");
    }
  });

  it.each(BUNDLED_SKILL_IDS)("%s has a readable SKILL.md and its license", async id => {
    const text = await readFile(path.join(root, id, "SKILL.md"), "utf8");
    const skill = parseSkill(text, "fallback");
    expect(skill.name).toBe(id);
    expect(skill.description).not.toBe("");
    if (id !== "meeting-report") expect((await lstat(path.join(root, id, "LICENSE.txt"))).isFile()).toBe(true);
  });

  it.each(METHODS)("method skill %s is short plain text", async id => {
    expect((await walk(path.join(root, id))).sort()).toEqual(id === "meeting-report" ? ["SKILL.md"] : ["LICENSE.txt", "SKILL.md"]);
    const body = (await readFile(path.join(root, id, "SKILL.md"), "utf8")).replace(/^---\n[\s\S]*?\n---\n/, "").trim();
    expect(body.length).toBeGreaterThan(200);
    expect(body.length).toBeLessThanOrEqual(1500);
    if (id !== "meeting-report") expect(body).toContain("改编自 obra/superpowers 的 ");
  });

  it("matches the manifest file by file", async () => {
    const manifest = await json<BundledSkillsManifest>("manifest.json");
    const files: Record<string, string> = {};
    for (const file of await walk(root)) {
      if (file === "catalog.json" || file === "manifest.json") continue;
      files[file] = createHash("sha256").update(await readFile(path.join(root, file))).digest("hex");
    }
    expect(manifest.files).toEqual(files);
    const lines = Object.keys(files).sort().map(file => `${file} ${files[file]}`).join("\n");
    expect(manifest.version).toBe(createHash("sha256").update(lines).digest("hex").slice(0, 12));
  });

  it("is shipped as an app resource", async () => {
    const config = JSON.parse(await readFile(new URL("../../../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
    expect(config.bundle.resources["../apps/agent-sidecar/skills/"]).toBe("sidecar/skills/");
  });
});
