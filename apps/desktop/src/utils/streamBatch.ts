import type { AgentEvent } from "../services/agentClient";
import { liveSummary, type RunState, type TranscriptItem } from "../types/app";
import { appendTextDelta, applyAgentEvent, RECENT_EVENT_LIMIT, summarizeEvents } from "./transcript";

type Delta = Extract<AgentEvent, { type: "text_delta" }>;
type Commit = (reduce: (state: RunState) => RunState) => void;

function attribute(state: RunState, author?: string, botId?: string, meta?: TranscriptItem["meta"]) {
  const last = state.transcript.at(-1);
  if (!last || !author || last.author || last.subagent || (last.tone && last.tone !== "normal")) return state;
  return { ...state, transcript: [...state.transcript.slice(0, -1),
    { ...last, author, ...(botId ? { botId } : {}), ...(meta && (meta.profile || meta.effort) ? { meta } : {}) }] };
}

// Keep wire-level counters and the recent event window, while committing text at most
// once per frame-sized batch. Tool boundaries and approvals must never wait for a timer.
export function createStreamBatch(
  commit: Commit,
  initialAuthor?: string,
  initialBotId?: string,
  initialMeta?: TranscriptItem["meta"]
) {
  let author = initialAuthor;
  let botId = initialBotId;
  let meta = initialMeta;
  let pending: Delta[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  function flush() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (!pending.length) return;
    const events = pending;
    const speaker = author;
    const speakerBotId = botId;
    const speakerMeta = meta;
    pending = [];
    // Join neighbouring main-reply fragments; every sub-agent block stays separate.
    const segments: { text: string; subagent: boolean }[] = [];
    for (const event of events) {
      const subagent = !!event.parentToolUseId;
      const last = segments.at(-1);
      if (last && !subagent && !last.subagent) last.text += event.text;
      else segments.push({ text: event.text, subagent });
    }
    commit(state => {
      const previous = state.events.length ? state[liveSummary] ?? summarizeEvents(state.events) : summarizeEvents([]);
      return segments.reduce<RunState>(
        (next, { text, subagent }) => attribute(appendTextDelta(next, text, subagent), speaker, speakerBotId, speakerMeta), {
          ...state,
          [liveSummary]: { ...previous, stats: { ...previous.stats, total: previous.stats.total + events.length } },
          events: state.events.concat(events).slice(-RECENT_EVENT_LIMIT)
        });
    });
  }
  return {
    flush,
    speaker(name: string, id?: string, nextMeta?: TranscriptItem["meta"]) { flush(); author = name; botId = id; meta = nextMeta; },
    push(event: AgentEvent) {
      if (event.type === "text_delta") {
        pending.push(event);
        if (pending.length >= 128) flush();
        else timer ??= setTimeout(flush, 32);
        return;
      }
      flush();
      const speaker = author;
      const speakerBotId = botId;
      const speakerMeta = meta;
      commit(state => {
        const next = applyAgentEvent(state, event);
        return event.type === "result" && next.transcript !== state.transcript
          ? attribute(next, speaker, speakerBotId, speakerMeta) : next;
      });
    }
  };
}
