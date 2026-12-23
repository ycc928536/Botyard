import { invoke } from "@tauri-apps/api/core";

const EXTENSIONS: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/bmp": "bmp", "image/heic": "heic"
};

export function imageFilesFromClipboard(data: DataTransfer | null): File[] {
  return Array.from(data?.files ?? []).filter(file => file.type in EXTENSIONS);
}

/** What the sidecar can send to a model as it is. */
const SENDABLE = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MAX_BYTES = 3.75 * 1024 * 1024;
const MAX_SIDE = 2000;

async function toJpeg(file: File): Promise<File> {
  try {
    const image = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d")!;
    // JPEG has no transparency; without this, clear areas turn black.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob || blob.size > MAX_BYTES) throw new Error("too large");
    return new File([blob], "image.jpg", { type: "image/jpeg" });
  } catch {
    throw new Error("图片无法转换，没有添加。请换成 PNG 或 JPEG 再试。");
  }
}

/** Stores a pasted image on disk and returns its absolute path, to be attached like any context file. */
export async function savePastedImage(source: File, { chatOnly = false } = {}): Promise<string> {
  // In a project the model opens the file itself; only chat-only sends the bytes.
  const file = chatOnly && (!SENDABLE.includes(source.type) || source.size > MAX_BYTES) ? await toJpeg(source) : source;
  const bytes = new Uint8Array(await file.arrayBuffer());
  return invoke<string>("save_attachment", bytes, { headers: { "x-ext": EXTENSIONS[file.type] ?? "png" } });
}
