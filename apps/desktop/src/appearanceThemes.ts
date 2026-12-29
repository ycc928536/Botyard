export const appearanceThemes = {
  mira: "极简蓝白",
  paper: "素白",
  parchment: "羊皮纸",
  fjord: "雾蓝",
  iris: "暮紫",
  forest: "森林",
  mint: "薄荷",
  honey: "蜜蜂",
  gray: "石墨灰",
  ocean: "海蓝",
  lavender: "紫藤",
  sakura: "樱粉",
  bean: "护眼·豆绿",
  cream: "护眼·米黄"
} as const;

export type AppearanceTheme = keyof typeof appearanceThemes;

export const colorModes = {
  system: "跟随系统",
  light: "浅色",
  dark: "深色"
} as const;

export function isAppearanceTheme(value: unknown): value is AppearanceTheme {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(appearanceThemes, value);
}
