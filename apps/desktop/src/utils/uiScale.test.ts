import { beforeEach, describe, expect, it, vi } from "vitest";

import { applyUiScale, uiScale } from "./uiScale";

const setZoom = vi.hoisted(() => vi.fn(async () => {}));
const runtime = vi.hoisted(() => ({ tauri: true }));

vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ setZoom }) }));
vi.mock("./botStore", () => ({ isTauriRuntime: () => runtime.tauri }));

beforeEach(() => { setZoom.mockClear(); runtime.tauri = true; });

describe("interface scale", () => {
  it.each([["xsmall", 0.8], ["small", 0.9], ["normal", 1], ["large", 1.1]] as const)("scales the whole webview for %s", async (size, scale) => {
    expect(uiScale(size)).toBe(scale);
    await applyUiScale(size);
    expect(setZoom).toHaveBeenCalledWith(scale);
  });

  it("does nothing in a browser preview", async () => {
    runtime.tauri = false;
    await applyUiScale("small");
    expect(setZoom).not.toHaveBeenCalled();
  });
});
