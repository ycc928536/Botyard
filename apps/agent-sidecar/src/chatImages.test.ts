import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { IMAGE_READ_ERROR } from "@app/protocol";

import { loadChatImages, userMessage } from "./chatImages.js";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
let base: string, root: string;
const put = async (name: string, content: Buffer | string = PNG, dir = root) => {
  await writeFile(path.join(dir, name), content);
  return path.join(dir, name);
};
beforeEach(async () => {
  base = await mkdtemp(path.join(tmpdir(), "chat-images-"));
  root = path.join(base, "attachments");
  await mkdir(root);
});
afterEach(() => rm(base, { recursive: true, force: true }));

const load = (...paths: string[]) => loadChatImages(paths.map(item => ({ path: item })), root);

describe("loadChatImages", () => {
  it("returns base64 blocks, judging the format by the file header", async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]);
    const gif = Buffer.from("GIF89a....");
    const webp = Buffer.from("RIFF0000WEBPVP8 ");
    const blocks = await load(await put("paste-1.png"), await put("paste-2.png", jpeg),
      await put("paste-3.gif", gif), await put("paste-4.webp", webp));
    expect(blocks.map(block => block.source.media_type)).toEqual(["image/png", "image/jpeg", "image/gif", "image/webp"]);
    expect(blocks[0]).toEqual({ type: "image", source: { type: "base64", media_type: "image/png", data: PNG.toString("base64") } });
    expect(await loadChatImages([], root)).toEqual([]);
  });

  const bad: Array<[string, () => Promise<string>]> = [
    ["outside the folder", () => put("paste-1.png", PNG, base)],
    ["a link leading outside", async () => {
      const outside = await put("paste-1.png", PNG, base);
      await symlink(outside, path.join(root, "paste-link.png"));
      return path.join(root, "paste-link.png");
    }],
    ["not named paste-*", () => put("photo.png")],
    ["text wearing an image extension", () => put("paste-1.png", "secret text")],
    ["too large", () => put("paste-1.png", Buffer.concat([PNG, Buffer.alloc(3.75 * 1024 * 1024)]))],
    ["missing", async () => path.join(root, "paste-gone.png")],
    ["a folder", async () => { await mkdir(path.join(root, "paste-dir.png")); return path.join(root, "paste-dir.png"); }],
  ];

  it.each(bad)("refuses %s, and skips it when optional", async (_name, make) => {
    const file = await make();
    const error = await load(file).then(() => undefined, (reason: Error) => reason);
    expect(error?.message.startsWith(IMAGE_READ_ERROR)).toBe(true);
    expect(error?.message).not.toContain("secret text");
    expect(await loadChatImages([{ path: file, optional: true }], root)).toEqual([]);
  });

  it("sends at most four", async () => {
    const files = await Promise.all([1, 2, 3, 4, 5].map(n => put(`paste-${n}.png`)));
    await expect(load(...files)).rejects.toThrow(IMAGE_READ_ERROR + "一次最多发送 4 张");
    expect(await loadChatImages(files.map(file => ({ path: file, optional: true })), root)).toHaveLength(4);
  });
});

describe("userMessage", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  it("keeps a plain string without images and puts images before the text", () => {
    expect(userMessage("hi", id).message.content).toBe("hi");
    const block = { type: "image" as const, source: { type: "base64" as const, media_type: "image/png" as const, data: "AA==" } };
    expect(userMessage("hi", id, [block]).message.content).toEqual([block, { type: "text", text: "hi" }]);
  });
});
