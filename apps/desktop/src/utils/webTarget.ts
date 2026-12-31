import { isSecretKeyName, isSecretValue } from "./redaction";

export const isWebSearch = (name: string) => /^web_?search$/i.test(name);

// Older transcripts contain the complete serialized input, including the fetch prompt.
export function webTarget(name: string, input: unknown) {
  const search = isWebSearch(name);
  let value = input;
  if (typeof value === "string" && value.trimStart().startsWith("{")) {
    try { value = JSON.parse(value); } catch { return; }
  }
  if (value && typeof value === "object") {
    const data = value as Record<string, unknown>;
    value = search ? data.query ?? data.Query ?? data.search_query : data.url ?? data.URL ?? data.Url ?? data.uri;
  }
  if (typeof value !== "string" || !value.trim()) return;
  const text = value.trim();
  if (search) return { text };
  if (!/^https?:\/\//i.test(text)) return;
  try {
    const url = new URL(text);
    let hidden = !!(url.username || url.password);
    if (hidden) url.username = "REDACTED";
    url.password = "";
    for (const [key, val] of [...url.searchParams]) {
      if (isSecretKeyName(key) || isSecretValue(val) || /^(key|api-key|sig|signature|session|x-amz-signature)$/i.test(key)) {
        url.searchParams.set(key, "REDACTED");
        hidden = true;
      }
    }
    return { text: hidden ? url.href : text, host: url.host, path: url.pathname + url.search + url.hash,
      href: hidden ? undefined : url.href };
  } catch { return; }
}
