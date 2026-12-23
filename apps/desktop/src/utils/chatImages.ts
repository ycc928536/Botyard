/** Which pasted images a chat-only turn sends. The sidecar reads them; this only picks the paths. */
import type { ChatImage } from "@app/protocol";

import type { TranscriptItem } from "../types/app";
import { splitPromptContext } from "./transcript";

const MAX_IMAGES = 4;
export const IMAGE_HINT = "本次带了图片。如果当前模型不支持图片，请换一个支持图片的模型再试。";

export const isPastedImage = (path: string) =>
  /[\\/]\.agentmatrix[\\/]attachments[\\/]paste-[^\\/]*\.(png|jpe?g|gif|webp|bmp|heic)$/i.test(path);

const isImageLine = (line: string) => splitPromptContext(line).references.some(isPastedImage);

export function chatImages(prompt: string, transcript: TranscriptItem[], contextStart?: string): { text: string; images: ChatImage[]; note: string } {
  const current = [...new Set(splitPromptContext(prompt).references.filter(isPastedImage))];
  const text = current.length ? prompt.split("\n").filter(line => !isImageLine(line)).join("\n") : prompt;

  const start = contextStart ? transcript.findIndex(row => row.id === contextStart) : -1;
  let last = transcript.length - 1;
  while (last > start && transcript[last]!.tone !== "user") last--;
  const earlier = contextStart && start < 0 ? [] : transcript.slice(start + 1, Math.max(last, 0))
    .flatMap(row => row.tone === "user" ? row.contextReferences ?? [] : [])
    .filter(path => isPastedImage(path) && !current.includes(path));
  // A path sent twice counts once, at its latest position.
  const distinct = [...new Set(earlier.reverse())].reverse();
  const room = Math.max(0, MAX_IMAGES - current.length);
  const images: ChatImage[] = [
    ...(room ? distinct.slice(-room) : []).map(path => ({ path, optional: true })),
    // All of them, even past the limit: the sidecar says so rather than dropping one unnoticed.
    ...current.map(path => ({ path })),
  ];
  const note = !images.length ? "" : `附图 ${images.length} 张，按时间先后排列` +
    (current.length ? `，最后 ${current.length} 张来自本条消息` : "");
  return { text, images, note };
}
