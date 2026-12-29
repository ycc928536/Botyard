import type { CSSProperties } from "react";

// Hues chosen to stay readable on both light and dark surfaces.
const hues = [8, 28, 48, 96, 150, 176, 200, 222, 256, 282, 312, 338];

function hash(text: string): number {
  let value = 5381;
  for (const char of text) value = ((value << 5) + value + (char.codePointAt(0) ?? 0)) >>> 0;
  return value;
}

export function avatarHue(name: string): number {
  return hues[hash(name.trim().toLowerCase()) % hues.length]!;
}

export function avatarGlyph(name: string, emoji?: string): string {
  return emoji?.trim() ? Array.from(emoji.trim())[0]! : Array.from(name.trim())[0] ?? "?";
}

export function avatarStyle(name: string): CSSProperties {
  const hue = avatarHue(name);
  return {
    background: `hsl(${hue} 70% 50% / 0.16)`,
    // Pulled towards the theme's text colour, so the letter stays legible in dark mode.
    color: `color-mix(in srgb, hsl(${hue} 60% 48%) 55%, var(--text-primary))`
  };
}
