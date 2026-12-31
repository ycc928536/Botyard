import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    projects: [
      resolve(root, "apps/desktop/vite.config.ts"),
      resolve(root, "apps/agent-sidecar/vitest.config.ts"),
      resolve(root, "packages/protocol/vitest.config.ts")
    ]
  }
});
