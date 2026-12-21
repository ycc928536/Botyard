import { invoke } from "@tauri-apps/api/core";

const EXTENSIONS: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/bmp": "bmp", "image/heic": "heic"
};

export function imageFilesFromClipboard(data: DataTransfer | null): File[] {
  return Array.from(data?.files ?? []).filter(file => file.type in EXTENSIONS);
}

/** Stores a pasted image on disk and returns its absolute path, to be attached like any context file. */
export async function savePastedImage(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return invoke<string>("save_attachment", bytes, { headers: { "x-ext": EXTENSIONS[file.type] ?? "png" } });
}
