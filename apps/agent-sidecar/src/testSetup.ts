/** No sidecar test may read or write the developer's own Claude or app folders. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

const home = mkdtempSync(join(tmpdir(), "botyard-test-home-"));
process.env.HOME = home;
process.env.CLAUDE_CONFIG_DIR = join(home, ".claude");
afterAll(() => rmSync(home, { recursive: true, force: true }));
