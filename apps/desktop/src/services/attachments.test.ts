import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn(async () => "/h/.agentmatrix/attachments/paste-1.jpg"));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { savePastedImage } from "./attachments";

const file = (type: string, size = 3) => new File([new Uint8Array(size)], "x", { type });
const saved = () => (invoke.mock.calls[0] as unknown as [string, Uint8Array, { headers: Record<string, string> }]);

describe("savePastedImage", () => {
  const drawImage = vi.fn();
  let drawn: { width: number; height: number };
  beforeEach(() => {
    invoke.mockClear();
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 4000, height: 1000, close: () => {} })));
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage, fillRect: vi.fn() } as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, done) {
      drawn = { width: this.width, height: this.height };
      done(new Blob([new Uint8Array([0xff, 0xd8])], { type: "image/jpeg" }));
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it.each([["HEIC", file("image/heic")], ["BMP", file("image/bmp")], ["a huge PNG", file("image/png", 4 * 1024 * 1024)]])(
    "turns %s into a smaller JPEG for chat-only", async (_name, source) => {
      await savePastedImage(source, { chatOnly: true });
      expect(saved()[2]).toEqual({ headers: { "x-ext": "jpg" } });
      expect(drawn).toEqual({ width: 2000, height: 500 });
    });

  it("keeps a small PNG, and every file in a project, as they are", async () => {
    await savePastedImage(file("image/png"), { chatOnly: true });
    expect(saved()[2]).toEqual({ headers: { "x-ext": "png" } });
    invoke.mockClear();
    await savePastedImage(file("image/heic"));
    expect(saved()[2]).toEqual({ headers: { "x-ext": "heic" } });
    expect(createImageBitmap).not.toHaveBeenCalled();
  });

  it("adds nothing when the image cannot be converted", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn(async () => { throw new Error("decode"); }));
    await expect(savePastedImage(file("image/heic"), { chatOnly: true })).rejects.toThrow("无法转换");
    expect(invoke).not.toHaveBeenCalled();
  });
});
