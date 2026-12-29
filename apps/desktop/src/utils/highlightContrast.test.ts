import { appearanceThemes } from "../appearanceThemes";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/styles.css", "utf8");

function hexOf(block: string, name: string): string | undefined {
  const literal = block.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{3,8})`));
  if (literal) return literal[1];
  const alias = block.match(new RegExp(`--${name}:\\s*var\\((--[A-Za-z-]+)\\)`));
  return alias ? hexOf(block, alias[1].slice(2)) : undefined;
}

function luminance(hex: string): number {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16) / 255);
  const f = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrast(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)];
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

const selectors = [
  ".codex-window",
  ...Object.keys(appearanceThemes).flatMap(name => [
    `.codex-window[data-theme="${name}"]`,
    `.codex-window[data-theme="${name}"][data-color-mode="dark"]`
  ])
];

function variables(selector: string) {
  const block = css.split(`${selector} {`)[1]?.split("}")[0];
  if (!block) throw new Error(`theme block not found: ${selector}`);
  return block;
}

describe("highlight.js token colors meet WCAG AA contrast against --code-bg", () => {
  it.each(selectors)("%s", selector => {
    const shared = selector.endsWith('[data-color-mode="dark"]')
      ? variables('.codex-window[data-color-mode="dark"]')
      : variables(".codex-window");
    const block = variables(selector) + shared;
    const codeBg = hexOf(block, "code-bg");
    expect(codeBg).toBeTruthy();
    for (const token of ["hljs-keyword", "hljs-string", "hljs-number", "hljs-builtin", "hljs-comment"]) {
      const color = hexOf(block, token);
      expect(color, `${token} not resolvable`).toBeTruthy();
      expect(contrast(color!, codeBg!), `${token} vs --code-bg (${codeBg})`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
