import { defineWorkspace } from "vitest/config";

export default defineWorkspace([
  "apps/desktop/vite.config.ts",
  "apps/agent-sidecar/vitest.config.ts",
  "packages/*/vitest.config.ts"
]);
