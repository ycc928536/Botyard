// "Needs you" items: each deliverable or decision a Bot is tracking, stored in items.json.

export type ItemStatus = "active" | "waiting" | "needs_you" | "done" | "cancelled";

export type BotItem = {
  id: string;
  title: string;
  doneMeans: string;
  status: ItemStatus;
  result?: string;
  ask?: string;
  options?: string[];
  createdAt: string;
  updatedAt: string;
};

export const ITEM_STATUSES: readonly ItemStatus[] = ["active", "waiting", "needs_you", "done", "cancelled"];
export const MAX_ITEM_OPTIONS = 4;

export function parseItems(text: string | null | undefined): BotItem[] {
  if (!text) return [];
  try {
    const value: unknown = JSON.parse(text);
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is BotItem => !!item && typeof item === "object"
      && typeof (item as BotItem).id === "string" && typeof (item as BotItem).title === "string"
      && ((item as BotItem).result === undefined || typeof (item as BotItem).result === "string")
      && ITEM_STATUSES.includes((item as BotItem).status));
  } catch {
    return [];
  }
}

export function serializeItems(items: BotItem[]): string {
  return JSON.stringify(items, null, 2) + "\n";
}

export function addItem(items: BotItem[], input: { title: string; doneMeans: string }, now: string, id: string): BotItem[] {
  const title = input.title.trim();
  if (!title) throw new Error("待办标题不能为空。");
  return [...items, { id, title, doneMeans: input.doneMeans.trim(), status: "active", createdAt: now, updatedAt: now }];
}

export function setItem(items: BotItem[], id: string, patch: { status: ItemStatus; ask?: string; options?: string[] }, now: string): BotItem[] {
  if (!ITEM_STATUSES.includes(patch.status)) throw new Error("未知的待办状态。");
  const target = items.find((item) => item.id === id);
  if (!target) throw new Error(`找不到待办：${id}`);
  if (target.status === "done" || target.status === "cancelled") throw new Error("待办已结束，不能再修改。");
  const options = (patch.options ?? []).map((option) => option.trim()).filter(Boolean);
  if (options.length > MAX_ITEM_OPTIONS) throw new Error(`候选回复最多 ${MAX_ITEM_OPTIONS} 条。`);
  const ask = patch.ask?.trim();
  if (patch.status === "needs_you" && !ask) throw new Error("“需要你”状态必须说明要问用户什么。");
  return items.map((item) => {
    if (item.id !== id) return item;
    const { ask: _ask, options: _options, ...rest } = item;
    return {
      ...rest, status: patch.status, updatedAt: now,
      ...(patch.status === "needs_you" ? { ask, ...(options.length ? { options } : {}) } : {}),
    };
  });
}

export function doneItem(items: BotItem[], id: string, now: string, result?: string) {
  const text = result?.trim();
  if (text && text.length > 500) throw new Error("待办结果不能超过 500 字。");
  const next = setItem(items, id, { status: "done" }, now);
  return text ? next.map(item => item.id === id ? { ...item, result: text } : item) : next;
}

export const cancelItem = (items: BotItem[], id: string, now: string) => setItem(items, id, { status: "cancelled" }, now);
export const needsYou = (items: BotItem[]) => items.filter((item) => item.status === "needs_you");
