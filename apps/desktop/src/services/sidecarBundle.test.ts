import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("bundled sidecar launcher", () => {
  it("uses the Node runtime bundled inside the macOS app", () => {
    const launcher = readFileSync(
      resolve(process.cwd(), "../../src-tauri/bin/agent-sidecar-aarch64-apple-darwin"),
      "utf8"
    );

    expect(launcher).toContain('node_bin="$contents_dir/MacOS/node"');
    expect(launcher).toContain('exec "$node_bin" "$entry"');
    expect(launcher).not.toContain("exec node ");
  });
});
