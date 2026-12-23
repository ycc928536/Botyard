import type { TranscriptItem } from "../types/app";

/** Character budget for the history excerpt sent with a turn. */
export const HISTORY_LIMIT = 12000;

/**
 * Recent dialogue before the latest user turn, oldest first, as "speaker：text" lines.
 * Tool and error rows are skipped. Returns "" when `contextStart` points at a message
 * that is no longer in the transcript, so a stale boundary never leaks compacted history.
 */
export function collectHistory(
  transcript: TranscriptItem[],
  contextStart?: string,
  limit = HISTORY_LIMIT
): string {
  const start = contextStart ? transcript.findIndex(message => message.id === contextStart) : -1;
  if (contextStart && start < 0) return "";
  let history = "";
  let cursor = transcript.length - 1;
  while (cursor > start && transcript[cursor].tone !== "user") cursor--;
  while (--cursor > start && history.length < limit) {
    const row = transcript[cursor];
    if (row.tone === "tool" || row.tone === "error" || row.subagent) continue;
    const speaker = row.tone === "user" ? "用户：" : row.author ? row.author + "：" : "";
    history = (speaker + row.text.slice(-limit) + (history ? "\n" + history : "")).slice(-limit);
  }
  return history;
}

/** Compress reference material only. Keep the current instruction and hard budget checks intact. */
export function excerpt(text:string, limit:number) {
  if (text.length <= limit) return text;
  const marker="\n…已压缩…\n";
  if (limit<=marker.length) return limit>0 ? text.slice(-limit) : "";
  const head=Math.floor((limit-marker.length)/3);
  return text.slice(0,head)+marker+text.slice(-(limit-marker.length-head));
}

export function references(rows:string[], budget:number) {
  if (!rows.length || budget<=0) return "";
  const text=rows.join("\n\n");
  if (text.length<=budget) return text;
  // Retain an excerpt from each speaker, reserving more room for recent evidence.
  const recent=rows.slice(-Math.max(1,Math.floor(budget/180)));
  const weights=recent.map((_,i)=>i>=recent.length-2 ? 2 : 1);
  const unit=Math.max(0,Math.floor((budget-2*(recent.length-1))/weights.reduce((a,b)=>a+b,0)));
  return recent.map((row,i)=>excerpt(row,unit*weights[i])).join("\n\n");
}
