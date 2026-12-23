import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/styles.css", "utf8");
const BACKGROUNDS = ["app-bg", "panel-bg", "surface-bg", "surface-muted"];
const THEMES = ["forest", "mint", "honey", "parchment", "gray", "ocean", "lavender", "sakura", "bean", "cream"];

function variables(selector: string): Record<string, string> {
  const escaped = selector.replace(/[.[\]()]/g, "\\$&");
  const block = css.match(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`))?.[1];
  if (!block) throw new Error(`theme block not found: ${selector}`);
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)].map(m => [m[1]!, m[2]!]));
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const theme = (name: string, mode?: string) =>
  `.codex-window[data-theme="${name}"]${mode ? `[data-color-mode="${mode}"]` : ""}`;

const BLOCKS = [".codex-window", ...THEMES.flatMap(name => [theme(name), theme(name, "dark"), theme(name, "system")])];

describe("secondary and muted text stay readable in every theme", () => {
  it.each(BLOCKS)("%s", selector => {
    const vars = variables(selector);
    for (const background of BACKGROUNDS) {
      const bg = vars[background]!;
      const secondary = contrast(vars["text-secondary"]!, bg);
      const muted = contrast(vars["text-muted"]!, bg);
      expect(muted, `text-muted on ${background}`).toBeGreaterThanOrEqual(4.5);
      expect(secondary, `secondary should stay clearly stronger than muted on ${background}`)
        .toBeGreaterThanOrEqual(muted * 1.15);
    }
  });

  it.each(THEMES)("%s: following the system matches the dark block", name => {
    const [dark, system] = [variables(theme(name, "dark")), variables(theme(name, "system"))];
    expect([system["text-secondary"], system["text-muted"]]).toEqual([dark["text-secondary"], dark["text-muted"]]);
  });
});
