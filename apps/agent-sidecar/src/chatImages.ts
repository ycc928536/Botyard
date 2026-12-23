import { readFile, realpath, stat } from "node:fs/promises";
import type { UUID } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { IMAGE_READ_ERROR, type ChatImage } from "@app/protocol";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";

const MAX_IMAGES = 4;
const MAX_BYTES = 3.75 * 1024 * 1024;

export type ImageBlock = {
  type: "image";
  source: { type: "base64"; media_type: "image/png" | "image/jpeg" | "image/gif" | "image/webp"; data: string };
};

function mediaType(bytes: Buffer): ImageBlock["source"]["media_type"] | undefined {
  const text = (from: number, to: number) => bytes.toString("latin1", from, to);
  if (text(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (text(0, 3) === "\xff\xd8\xff") return "image/jpeg";
  if (text(0, 6) === "GIF87a" || text(0, 6) === "GIF89a") return "image/gif";
  if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp";
}

/** Only files the app itself saved for pasting: the request must not be able to read anything else. */
async function read(file: string, root: string): Promise<ImageBlock> {
  const refuse = (why: string) => new Error(`${IMAGE_READ_ERROR}图片 ${path.basename(file)} ${why}`);
  const [real, folder] = await Promise.all([realpath(file), realpath(root)]).catch(() => { throw refuse("找不到或无法读取"); });
  if (path.dirname(real) !== folder || !path.basename(real).startsWith("paste-")) throw refuse("不是本应用保存的粘贴图片");
  const unreadable = () => { throw refuse("找不到或无法读取"); };
  const info = await stat(real).catch(unreadable);
  if (!info.isFile()) throw refuse("不是文件");
  if (info.size > MAX_BYTES) throw refuse("超过 3.75 MB");
  const bytes = await readFile(real).catch(unreadable);
  const media_type = mediaType(bytes);
  if (!media_type) throw refuse("不是支持的图片格式（PNG、JPEG、GIF、WebP）");
  return { type: "image", source: { type: "base64", media_type, data: bytes.toString("base64") } };
}

/** Optional images (from earlier messages) are skipped when unusable; the current message's are not. */
export async function loadChatImages(images: ChatImage[], root = path.join(homedir(), ".agentmatrix", "attachments")) {
  const blocks: ImageBlock[] = [];
  for (const image of images) {
    try {
      if (blocks.length >= MAX_IMAGES) throw new Error(`${IMAGE_READ_ERROR}一次最多发送 ${MAX_IMAGES} 张图片`);
      blocks.push(await read(image.path, root));
    } catch (error) {
      if (!image.optional) throw error;
    }
  }
  return blocks;
}

export function userMessage(prompt: string, uuid: UUID, images: ImageBlock[] = []): SDKUserMessage {
  return {
    type: "user",
    message: { role: "user", content: images.length ? [...images, { type: "text", text: prompt }] : prompt },
    parent_tool_use_id: null,
    uuid,
  };
}
