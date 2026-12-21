import { describe, expect, it } from "vitest";
import { avatarGlyph, avatarHue, avatarStyle } from "./botAvatar";

describe("bot avatar", () => {
  it("derives a stable colour from the name", () => {
    expect(avatarHue("测试员")).toBe(avatarHue(" 测试员 "));
    expect(avatarStyle("测试员")).toEqual(avatarStyle("测试员"));
    const hues = new Set(["架构", "开发", "审查", "测试", "文档", "部署", "性能", "数据"].map(avatarHue));
    expect(hues.size).toBeGreaterThan(3);
  });

  it("prefers the emoji and falls back to the first character", () => {
    expect(avatarGlyph("测试员", "🧪")).toBe("🧪");
    expect(avatarGlyph("测试员")).toBe("测");
    expect(avatarGlyph("  ", "")).toBe("?");
  });
});
