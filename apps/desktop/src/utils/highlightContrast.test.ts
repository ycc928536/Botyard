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

const THEME_BLOCKS = [
  ["default (light)", /\.codex-window\s*\{([\s\S]*?)\n\}/],
  ["forest (light)", /\.codex-window\[data-theme="forest"\]\s*\{([\s\S]*?)\n\}/],
  ["forest (dark)", /\.codex-window\[data-theme="forest"\]\[data-color-mode="dark"\]\s*\{([\s\S]*?)\n\}/],
  ["mint (light)", /\.codex-window\[data-theme="mint"\]\s*\{([\s\S]*?)\n\}/],
  ["mint (dark)", /\.codex-window\[data-theme="mint"\]\[data-color-mode="dark"\]\s*\{([\s\S]*?)\n\}/],
  ["honey (light)", /\.codex-window\[data-theme="honey"\]\s*\{([\s\S]*?)\n\}/],
  ["honey (dark)", /\.codex-window\[data-theme="honey"\]\[data-color-mode="dark"\]\s*\{([\s\S]*?)\n\}/],
  ["parchment (light)", /\.codex-window\[data-theme="parchment"\]\s*\{([\s\S]*?)\n\}/],
  ["parchment (dark)", /\.codex-window\[data-theme="parchment"\]\[data-color-mode="dark"\]\s*\{([\s\S]*?)\n\}/],
  ["gray (light)", /\.codex-window\[data-theme="gray"\]\s*\{([\s\S]*?)\n\}/],
  ["gray (dark)", /\.codex-window\[data-theme="gray"\]\[data-color-mode="dark"\]\s*\{([\s\S]*?)\n\}/],
  ["ocean (light)", /\.codex-window\[data-theme="ocean"\]\s*\{([\s\S]*?)\n\}/],
  ["ocean (dark)", /\.codex-window\[data-theme="ocean"\]\[data-color-mode="dark"\]\s*\{([\s\S]*?)\n\}/],
  ["lavender (light)", /\.codex-window\[data-theme="lavender"\]\s*\{([\s\S]*?)\n\}/],
  ["lavender (dark)", /\.codex-window\[data-theme="lavender"\]\[data-color-mode="dark"\]\s*\{([\s\S]*?)\n\}/],
  ["sakura (light)", /\.codex-window\[data-theme="sakura"\]\s*\{([\s\S]*?)\n\}/],
  ["sakura (dark)", /\.codex-window\[data-theme="sakura"\]\[data-color-mode="dark"\]\s*\{([\s\S]*?)\n\}/],
  ["bean (light)", /\.codex-window\[data-theme="bean"\]\s*\{([\s\S]*?)\n\}/],
  ["bean (dark)", /\.codex-window\[data-theme="bean"\]\[data-color-mode="dark"\]\s*\{([\s\S]*?)\n\}/],
  ["cream (light)", /\.codex-window\[data-theme="cream"\]\s*\{([\s\S]*?)\n\}/],
  ["cream (dark)", /\.codex-window\[data-theme="cream"\]\[data-color-mode="dark"\]\s*\{([\s\S]*?)\n\}/]
] as const;

describe("highlight.js token colors meet WCAG AA contrast against --code-bg", () => {
  it.each(THEME_BLOCKS)("%s", (_label, pattern) => {
    const block = css.match(pattern)?.[1];
    expect(block, `theme block not found: ${pattern}`).toBeTruthy();
    const codeBg = hexOf(block!, "code-bg");
    expect(codeBg).toBeTruthy();
    for (const token of ["hljs-keyword", "hljs-string", "hljs-number", "hljs-builtin", "hljs-comment"]) {
      const color = hexOf(block!, token) ?? hexOf(css, token);
      expect(color, `${token} not resolvable`).toBeTruthy();
      expect(contrast(color!, codeBg!), `${token} vs --code-bg (${codeBg})`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
