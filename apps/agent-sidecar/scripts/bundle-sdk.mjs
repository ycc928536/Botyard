// Collects the Claude Agent SDK files the packaged app needs in dist/node_modules, so that
// tauri.conf.json can name a fixed path instead of pnpm's hashed store directories.
import { constants, cpSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const scope = "node_modules/@anthropic-ai";
const sdk = realpathSync(path.join(root, scope, "claude-agent-sdk"));
const native = "claude-agent-sdk-darwin-arm64";
const target = path.join(root, "dist", scope);

rmSync(path.join(root, "dist/node_modules"), { recursive: true, force: true });
mkdirSync(path.join(target, "claude-agent-sdk"), { recursive: true });
for (const file of ["package.json", "sdk.mjs", "LICENSE.md", "README.md"]) {
  cpSync(path.join(sdk, file), path.join(target, "claude-agent-sdk", file));
}

try {
  // pnpm puts the platform package beside the SDK. Cloned where the disk supports it: it is over 300 MB.
  cpSync(realpathSync(path.join(sdk, "..", native)), path.join(target, native),
    { recursive: true, dereference: true, mode: constants.COPYFILE_FICLONE });
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  console.error(`未找到 ${native}。应用目前只支持在 Apple 芯片的 Mac 上打包，请在该平台运行 pnpm install。`);
  process.exit(1);
}
