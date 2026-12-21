import {
  factKey, addFact, checkFact, applyUndo, factSources, lastUndoable, parseJournal, parseMemory, pinFact, renderMemory,
  MEMORY_HEADER, type JournalEntry, type MemoryLine
} from "@app/protocol";
import { activeBotStore } from "./botStore";

const journalPath = "memory/.journal.jsonl";

export type MemoryRow = MemoryLine & { index: number; source: "user" | "bot" };
export type MemoryView = { rows: MemoryRow[]; undoable?: JournalEntry };

async function readState(id: string) {
  const store = activeBotStore();
  const [memory, journalText] = await Promise.all([store.readFile(id, "MEMORY.md"), store.readFile(id, journalPath)]);
  return { store, md: memory ?? MEMORY_HEADER, journalText: journalText ?? "", journal: parseJournal(journalText ?? "") };
}

async function appendJournal(id: string, previous: string, entry: Omit<JournalEntry, "id" | "ts" | "source">, source: "bot" | "user" = "user"): Promise<void> {
  const full: JournalEntry = { id: crypto.randomUUID(), ts: new Date().toISOString(), source, ...entry };
  const prefix = previous && !previous.endsWith("\n") ? previous + "\n" : previous;
  await activeBotStore().writeFile(id, journalPath, prefix + JSON.stringify(full) + "\n");
}

export async function loadMemoryView(id: string): Promise<MemoryView> {
  const { md, journal } = await readState(id);
  const sources = factSources(journal);
  const rows = parseMemory(md).lines.map((line, index) => ({ ...line, index, source: sources.get(line.text) ?? "user" }));
  return { rows, undoable: lastUndoable(journal) };
}

export async function deleteMemoryLine(id: string, index: number, expected?:string): Promise<void> {
  const { store, md, journalText } = await readState(id);
  const { header, lines } = parseMemory(md);
  const line = lines[index];
  if (!line || (expected!==undefined && expected!==line.text)) throw new Error("这条记忆已经不存在，请刷新后重试。");
  await store.writeFile(id, "MEMORY.md", renderMemory(header, lines.filter((_, i) => i !== index)));
  await appendJournal(id, journalText, { op: "remove", line: line.text, index });
}

export async function pinMemoryLine(id: string, index: number, expected?:string): Promise<void> {
  const { store, md, journalText } = await readState(id);
  if (expected!==undefined && parseMemory(md).lines[index]?.text!==expected) throw new Error("记忆已更新，请重新选择。");
  if (index === 0) return;
  const result = pinFact(md, index);
  await store.writeFile(id, "MEMORY.md", result.md);
  await appendJournal(id, journalText, { op: "pin", from: result.from, to: 0 });
}

export async function undoLastMemoryChange(id: string): Promise<boolean> {
  const { store, md, journalText, journal } = await readState(id);
  const entry = lastUndoable(journal);
  if (!entry) return false;
  await store.writeFile(id, "MEMORY.md", applyUndo(md, entry));
  await appendJournal(id, journalText, { op: "undo", undoes: entry.id });
  return true;
}

export async function addMemoryLine(id: string, text: string, source: "user" | "bot" = "user") {
  const check = checkFact(text);
  if (!check.ok) throw new Error(check.reason);
  const { store, md, journalText } = await readState(id);
  if (parseMemory(md).lines.some(line => factKey(line.body) === factKey(check.fact))) {
    if(source==="bot") return;
    throw new Error("已有相同记忆，无需重复添加。");
  }
  const next = addFact(md, check.fact, new Date().toISOString().slice(0, 10));
  await store.writeFile(id, "MEMORY.md", next.md);
  await appendJournal(id, journalText, { op: "add", line: next.line }, source);
}

export function reviewMemory(rows:MemoryRow[],now=Date.now()) {
  const seen=new Map<string,MemoryRow>();
  return rows.map(row=>{
    const key=factKey(row.body);
    const duplicate=seen.get(key);
    if(!duplicate) seen.set(key,row);
    const old=!!row.date && Date.parse(row.date)<=now-90*86400000;
    return {...row,duplicate,old};
  });
}

export async function cleanMemory(id:string,rows:MemoryRow[],selected:Set<number>) {
  if(!selected.size) return;
  const {store,md,journalText}=await readState(id);
  const current=parseMemory(md).lines;
  if(rows.length!==current.length || current.some((line,i)=>line.text!==rows[i].text))
    throw new Error("记忆已更新，请重新检查后再整理。");
  const removed:{line:string;index:number}[]=[];
  let cursor=0;
  const remaining=md.split(/\r?\n/u).filter((line,index)=>{
    if(!line.startsWith("- ")) return true;
    const indexInView=cursor++;
    if(!selected.has(indexInView)) return true;
    removed.push({line,index});
    return false;
  }).join(md.includes("\r\n") ? "\r\n" : "\n");
  if(removed.length!==selected.size) throw new Error("勾选的记录已变化，请刷新。");
  await store.writeFile(id,"MEMORY.md",remaining);
  try {
    await appendJournal(id,journalText,{op:"cleanup",removed});
  } catch(error) {
    if(await store.readFile(id,"MEMORY.md")===remaining) await store.writeFile(id,"MEMORY.md",md);
    throw error;
  }
}
