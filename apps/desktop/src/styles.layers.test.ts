import { appearanceThemes } from "./appearanceThemes";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/styles.css", "utf8");
const sidebarCss = readFileSync("src/components/sidebar.css", "utf8");
const THEMES = Object.keys(appearanceThemes);

function variables(selector: string): Record<string, string> {
  const escaped = selector.replace(/[.[\]()]/g, "\\$&");
  const block = css.match(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`))?.[1];
  if (!block) throw new Error(`theme block not found: ${selector}`);
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)].map(m => [m[1]!, m[2]!]));
}

function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map(i => {
      const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const theme = (name: string, mode?: string) =>
  `.codex-window[data-theme="${name}"]${mode ? `[data-color-mode="${mode}"]` : ""}`;

describe("surfaces are visibly layered", () => {
  it.each([".codex-window", ...THEMES.map(name => theme(name))])("%s (light)", selector => {
    const v = variables(selector);
    expect(contrast(v["panel-bg"]!, v["app-bg"]!), "sidebar vs page").toBeGreaterThanOrEqual(1.13);
    expect(contrast(v["border-color"]!, v["surface-bg"]!), "border vs card").toBeGreaterThanOrEqual(1.4);
    expect(contrast(v["border-color"]!, v["app-bg"]!), "border vs page").toBeGreaterThanOrEqual(1.35);
  });

  it.each(THEMES)("%s (dark)", name => {
    const v = variables(theme(name, "dark"));
    expect(contrast(v["panel-bg"]!, v["app-bg"]!), "sidebar vs page").toBeGreaterThanOrEqual(1.1);
    expect(contrast(v["surface-bg"]!, v["app-bg"]!), "card vs page").toBeGreaterThanOrEqual(1.25);
    expect(contrast(v["border-color"]!, v["surface-bg"]!), "border vs card").toBeGreaterThanOrEqual(1.4);
  });

  it.each(THEMES)("%s: previews share the actual light and dark palettes", name => {
    const sample = `.theme-preview[data-theme="${name}"]`;
    expect(css).toContain(`${sample},\n${theme(name)} {`);
    expect(css).toContain(`.codex-window[data-color-mode="dark"] ${sample},\n${theme(name, "dark")} {`);
  });

  it.each([".codex-window", ...THEMES.flatMap(name => [theme(name), theme(name, "dark")])])("%s: primary button text stays readable", selector => {
    const v = variables(selector);
    expect(contrast(v["accent-contrast"]!, v["accent-color"]!)).toBeGreaterThanOrEqual(4.5);
  });

  it("uses the full panel color for the sidebar", () => {
    expect(css).toMatch(/\n\.sidebar \{[^}]*background: var\(--panel-bg\);/);
  });

  it("keeps the new conversation action quiet until hovered", () => {
    const rule = sidebarCss.match(/\.sidebar \.sidebar-new-chat \{([^}]*)\}/)![1]!;
    expect(rule).toContain("background: transparent");
    expect(rule).not.toMatch(/border: 1px solid|box-shadow: var/);
    expect(sidebarCss).toMatch(/\.sidebar-new-chat:hover\s*\{[^}]*var\(--sidebar-hover\)/);
  });
});

describe("generating indicator", () => {
  it("starts on the same left edge as the reply text", () => {
    const rule = css.match(/\n\.thinking-indicator\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toContain("max-width: 820px;");
    expect(rule).toContain("padding: 10px 2px;");
  });
});
