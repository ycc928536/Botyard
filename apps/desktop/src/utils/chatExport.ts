import { invoke } from "@tauri-apps/api/core";
import type { TranscriptItem } from "../types/app";
import { isTauriRuntime } from "./botStore";
import { chatPdf } from "./chatPdf";

export const formats = { JSON: "json", Markdown: "md", HTML: "html", PDF: "pdf" } as const;
export type Format = keyof typeof formats;

export function chatMessages(items: TranscriptItem[]) {
  return items.filter((m, i) => !m.tool && !m.approval && m.text.trim() &&
    (m.tone === "user" || m.tone === "normal" || m.tone === "team-notice" ||
      (!m.tone && (i > 0 || m.author))))
    .map(m => ({
      role: m.tone === "user" ? "user" : "assistant",
      author: m.author || (m.tone === "user" ? "我" : "助手"),
      text: m.text
    }));
}

export type ChatMessages = ReturnType<typeof chatMessages>;

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function serializeChat(messages: ChatMessages, format: Exclude<Format, "PDF">) {
  if (format === "JSON") return JSON.stringify({ messages }, null, 2);
  if (format === "Markdown") return "# 聊天记录\n\n" + messages.map(m =>
    "## " + m.author + "\n\n" + m.text).join("\n\n---\n\n") + "\n";
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>聊天记录</title><style>
body{max-width:760px;margin:auto;padding:24px;font:16px/1.65 system-ui;color:#252525;overflow-wrap:anywhere}
article{padding:16px;border-bottom:1px solid #ddd}.user{background:#f4f5f7;border-radius:12px}
p{white-space:pre-wrap;margin:6px 0}</style><body><h1>聊天记录</h1>
${messages.map(m => `<article class="${m.role === "user" ? "user" : "assistant"}"><strong>${escapeHtml(m.author)}</strong><p>${escapeHtml(m.text)}</p></article>`).join("\n")}
</body></html>`;
}

export async function saveChat(messages: ChatMessages, format: Format) {
  const extension = formats[format];
  const data = format === "PDF" ? await chatPdf(messages) : new TextEncoder().encode(serializeChat(messages, format));
  return saveBytes(data, extension, false);
}

export function saveSnippet(text: string, language = "") {
  const aliases = new Map(Object.entries({ javascript:"js", typescript:"ts", python:"py", rust:"rs", bash:"sh", shell:"sh", markdown:"md", "c++":"cpp" }));
  const lang = language.toLowerCase();
  const ext = aliases.get(lang) ?? lang;
  return saveBytes(new TextEncoder().encode(text), /^(txt|rs|js|ts|tsx|jsx|py|java|go|sql|css|html|json|md|yaml|sh|xml|cpp|c|toml)$/.test(ext) ? ext : "txt", true);
}

export async function saveBytes(data: Uint8Array<ArrayBuffer>, extension: string, snippet: boolean) {
  if (isTauriRuntime()) return invoke<boolean>("save_chat_export", data, { headers: { "x-ext": extension, ...(snippet ? {"x-snippet":"1"} : {}) } });
  const anchor = document.createElement("a");
  anchor.href = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
  anchor.download = (extension==="xlsx"||extension==="csv"?"表格.":snippet ? "代码片段." : "聊天记录.") + extension;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 30000);
  return true;
}
