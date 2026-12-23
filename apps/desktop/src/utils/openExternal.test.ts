import { afterEach, describe, expect, it, vi } from "vitest";
import { openExternal } from "./openExternal";

afterEach(() => vi.restoreAllMocks());

describe("openExternal", () => {
  it("opens web and mail links and reports success", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await expect(openExternal("https://example.com")).resolves.toBe(true);
    await expect(openExternal("mailto:a@example.com")).resolves.toBe(true);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it.each(["file:///etc/passwd", "javascript:alert(1)", "tel:123"])("refuses %s", async url => {
    const open = vi.spyOn(window, "open");
    await expect(openExternal(url)).resolves.toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it("returns false when the system cannot open it", async () => {
    vi.spyOn(window, "open").mockImplementation(() => { throw new Error("denied"); });
    await expect(openExternal("https://example.com")).resolves.toBe(false);
  });
});
