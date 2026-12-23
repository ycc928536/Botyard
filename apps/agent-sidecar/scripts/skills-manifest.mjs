// Writes skills/manifest.json from the files on disk; with --check, only verifies that it is current.
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../skills", import.meta.url));
const sha256 = content => createHash("sha256").update(content).digest("hex");

async function walk(dir, prefix) {
  const found = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const relative = prefix + entry.name;
    if (entry.name === "__pycache__" || entry.name === ".DS_Store" || !(entry.isFile() || entry.isDirectory())) {
      throw new Error(`skills/${relative} 不应打包`);
    }
    if (entry.isDirectory()) found.push(...await walk(path.join(dir, entry.name), relative + "/"));
    else found.push(relative);
  }
  return found;
}

const files = {};
for (const entry of await readdir(root, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  for (const file of await walk(path.join(root, entry.name), entry.name + "/")) {
    files[file] = sha256(await readFile(path.join(root, file)));
  }
}
const names = Object.keys(files).sort();
const manifest = JSON.stringify({
  version: sha256(names.map(name => `${name} ${files[name]}`).join("\n")).slice(0, 12),
  files: Object.fromEntries(names.map(name => [name, files[name]]))
}, null, 2) + "\n";

const target = path.join(root, "manifest.json");
if (process.argv.includes("--check")) {
  if (await readFile(target, "utf8").catch(() => "") !== manifest) {
    console.error("skills/manifest.json 与技能文件不一致，请运行 pnpm --filter @app/agent-sidecar skills:manifest");
    process.exit(1);
  }
} else {
  await writeFile(target, manifest);
}
