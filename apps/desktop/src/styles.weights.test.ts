import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(name => name.endsWith(".css"));
const css = readFileSync("src/styles.css", "utf8");

describe("thinner text", () => {
  it("leaves no bold weight that the switch cannot reach", () => {
    const fixed = files.flatMap(name =>
      (readFileSync(join("src", name), "utf8").match(/(?<!-)font(-weight)?:\s*[5-8]\d\d\b/g) ?? []).map(found => `${name}: ${found}`));
    expect(fixed).toEqual([]);
  });

  it("lowers every weight step when switched on", () => {
    const light = css.match(/\.codex-window\[data-text-weight="light"\]\s*\{([^}]*)\}/)?.[1] ?? "";
    for (const [step, weight] of [[500, 400], [550, 400], [600, 500], [650, 500], [700, 600], [750, 600], [800, 600]]) {
      expect(css).toContain(`--fw-${step}: ${step};`);
      expect(light).toContain(`--fw-${step}: ${weight};`);
    }
  });
});
