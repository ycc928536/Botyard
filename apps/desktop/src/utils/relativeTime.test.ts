import { describe, expect, it } from "vitest";
import { relativeTime } from "./relativeTime";

describe("relativeTime", () => {
  const now = Date.parse("2026-12-20T12:00:00Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();
  it("formats minutes, hours and days in Chinese", () => {
    expect(relativeTime(ago(10_000), now)).toBe("刚刚");
    expect(relativeTime(ago(5 * 60_000), now)).toBe("5 分钟前");
    expect(relativeTime(ago(2 * 3_600_000), now)).toBe("2 小时前");
    expect(relativeTime(ago(3 * 86_400_000), now)).toBe("3 天前");
  });
  it("falls back to a date for old or invalid input", () => {
    expect(relativeTime(ago(60 * 86_400_000), now)).toMatch(/2026/);
    expect(relativeTime("bad", now)).toBe("");
  });
});
