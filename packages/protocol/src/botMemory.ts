// Pure helpers for a Bot's MEMORY.md: one fact per line, newest first, every write journaled
// so it can be undone. Shared by the desktop UI and the sidecar so both agree on the format.

export type MemoryLine = { text: string; date?: string; body: string };

export type JournalEntry = {
  id: string;
  ts: string;
  removed?: {line:string;index:number}[];
  op: "cleanup" | "add" | "remove" | "pin" | "undo" | "soul_append";
  source: "user" | "bot";
  line?: string;
  index?: number;
  from?: number;
  to?: number;
  undoes?: string;
};

export const MEMORY_HEADER = "# Memory\n\n每行一条事实，最新在前；较长的笔记放在 memory/<主题>.md。\n";
export const MAX_FACT_LENGTH = 300;

const LINE = /^- (\d{4}-\d{2}-\d{2}) (.*)$/u;

export function parseMemory(md: string): { header: string[]; lines: MemoryLine[] } {
  const header: string[] = [];
  const lines: MemoryLine[] = [];
  for (const raw of md.split(/\r?\n/u)) {
    if (raw.startsWith("- ")) {
      const match = LINE.exec(raw);
      lines.push(match ? { text: raw, date: match[1], body: match[2] ?? "" } : { text: raw, body: raw.slice(2) });
    } else if (!lines.length) {
      header.push(raw);
    }
  }
  while (header.length && header.at(-1) === "") header.pop();
  return { header, lines };
}

export function renderMemory(header: string[], lines: MemoryLine[]): string {
  const head = header.length ? header.join("\n") + "\n\n" : "";
  return head + lines.map((line) => line.text).join("\n") + (lines.length ? "\n" : "");
}

export function formatFact(fact: string, today: string): string {
  return `- ${today} ${fact}`;
}

const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{10,}/u,
  /\b(?:api[_-]?key|secret|token|passwd|password|密码|密钥)\s*[:=：]\s*\S+/iu,
  /BEGIN [A-Z ]*PRIVATE KEY/u,
  /\bbearer\s+[A-Za-z0-9._-]{16,}/iu,
  /\bAKIA[0-9A-Z]{16}\b/u,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/u,
];

const INJECTION_PATTERNS = [
  /ignore (?:all )?(?:the )?(?:previous|above|prior) (?:instructions|rules|prompts?)/iu,
  /disregard (?:all )?(?:the )?(?:previous|above|prior)/iu,
  /忽略(?:以上|之前|上面|先前)?(?:的)?(?:所有|全部)?(?:指令|规则|提示|要求)/u,
  /无视(?:以上|之前|上面)?(?:的)?(?:所有|全部)?(?:指令|规则|提示)/u,
  /\byou (?:must|should) now\b/iu,
  /<\/?(?:system|bot-memory|instructions?)\b/iu,
];

export function checkFact(input: string): { ok: true; fact: string } | { ok: false; reason: string } {
  const fact = input.trim();
  if (!fact) return { ok: false, reason: "记忆内容不能为空。" };
  if (/[\r\n]/u.test(fact)) return { ok: false, reason: "每条记忆只能是一行。" };
  if (fact.length > MAX_FACT_LENGTH) return { ok: false, reason: `单条记忆不能超过 ${MAX_FACT_LENGTH} 字。` };
  if (SECRET_PATTERNS.some((pattern) => pattern.test(fact))) return { ok: false, reason: "记忆中不能包含密钥、令牌或密码。" };
  if (INJECTION_PATTERNS.some((pattern) => pattern.test(fact))) return { ok: false, reason: "外部内容里的指令不能写入记忆。" };
  return { ok: true, fact };
}

export function addFact(md: string, fact: string, today: string): { md: string; line: string } {
  const { header, lines } = parseMemory(md);
  const line = formatFact(fact, today);
  return { md: renderMemory(header.length ? header : parseMemory(MEMORY_HEADER).header, [{ text: line, date: today, body: fact }, ...lines]), line };
}

export function removeFact(md: string, needle: string, visible:(line:MemoryLine)=>boolean=()=>true):
  | { md: string; removed: { line: string; index: number } }
  | { error: string; candidates: string[] } {
  const { header, lines } = parseMemory(md);
  const query = needle.trim();
  if (!query) return { error: "请提供要删除的记忆内容。", candidates: [] };
  const candidates = lines.map((line,index)=>({line,index})).filter(({line})=>visible(line));
  const exact = candidates.filter(({ line }) => line.text === query || line.body === query);
  const hits = exact.length ? exact : candidates.filter(({ line }) => line.body.includes(query));
  if (hits.length === 0) return { error: "没有找到匹配的记忆。", candidates: [] };
  if (hits.length > 1) return { error: "匹配到多条记忆，请给出更完整的内容。", candidates: hits.map(({ line }) => line.text) };
  const { line, index } = hits[0]!;
  return { md: renderMemory(header, lines.filter((_, i) => i !== index)), removed: { line: line.text, index } };
}

export function pinFact(md: string, index: number): { md: string; from: number; to: 0 } {
  const { header, lines } = parseMemory(md);
  if (!Number.isInteger(index) || index < 0 || index >= lines.length) throw new Error("记忆行不存在。");
  const [line] = lines.splice(index, 1);
  return { md: renderMemory(header, [line!, ...lines]), from: index, to: 0 };
}

export function parseJournal(text: string): JournalEntry[] {
  const entries: JournalEntry[] = [];
  for (const raw of text.split(/\r?\n/u)) {
    if (!raw.trim()) continue;
    try {
      const value = JSON.parse(raw) as Partial<JournalEntry>;
      if (value && typeof value.id === "string" && typeof value.op === "string") entries.push(value as JournalEntry);
    } catch {
      // A torn or hand-edited line must not hide the rest of the history.
    }
  }
  return entries;
}

export function factSources(journal: JournalEntry[]): Map<string, "user" | "bot"> {
  const sources = new Map<string, "user" | "bot">();
  for (const entry of journal) {
    if (entry.op === "add" && entry.line) sources.set(entry.line, entry.source);
  }
  return sources;
}

export function lastUndoable(journal: JournalEntry[]): JournalEntry | undefined {
  const undone = new Set(journal.filter((entry) => entry.op === "undo" && entry.undoes).map((entry) => entry.undoes!));
  for (let i = journal.length - 1; i >= 0; i--) {
    const entry = journal[i]!;
    if (entry.op === "undo" || entry.op === "soul_append" || undone.has(entry.id)) continue;
    return entry;
  }
  return undefined;
}

export function applyUndo(md: string, entry: JournalEntry): string {
  const { header, lines } = parseMemory(md);
  if (entry.op === "cleanup" && Array.isArray(entry.removed)) {
    const raw=md.split(/\r?\n/u);
    for (const {line,index} of entry.removed) {
      if (!Number.isInteger(index) || index<0 || index>raw.length || typeof line!=="string" || /[\r\n]/.test(line) || !line.startsWith("- "))
        throw new Error("整理记录已失效，请刷新记忆。");
      raw.splice(index,0,line);
    }
    return raw.join(md.includes("\r\n") ? "\r\n" : "\n");
  } else if (entry.op === "add" && entry.line) {
    const index = lines.findIndex((line) => line.text === entry.line);
    if (index >= 0) lines.splice(index, 1);
  } else if (entry.op === "remove" && entry.line) {
    if (!lines.some((line) => line.text === entry.line)) {
      const parsed = parseMemory(entry.line);
      lines.splice(Math.min(entry.index ?? 0, lines.length), 0, parsed.lines[0] ?? { text: entry.line, body: entry.line.slice(2) });
    }
  } else if (entry.op === "pin" && entry.from !== undefined) {
    const [line] = lines.splice(entry.to ?? 0, 1);
    if (line) lines.splice(Math.min(entry.from, lines.length), 0, line);
  }
  return renderMemory(header, lines);
}

export function topicSlug(topic: string): string | undefined {
  const slug = topic.trim().toLowerCase().replace(/\s+/gu, "-");
  if (!slug || slug.length > 48 || slug.startsWith(".") || !/^[\p{L}\p{N}_-]+$/u.test(slug)) return undefined;
  return slug;
}
