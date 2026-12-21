import { parseItems, serializeItems, setItem, type BotItem, type ItemStatus } from "@app/protocol";
import { activeBotStore } from "./botStore";
import type { Bot } from "./bots";

export async function loadItems(botId: string): Promise<BotItem[]> {
  return parseItems(await activeBotStore().readFile(botId, "items.json"));
}

/** Items of every persisted bot, keyed by bot id; bots without items are omitted. */
export async function loadAllItems(bots: Bot[]): Promise<Record<string, BotItem[]>> {
  const entries = await Promise.all(bots.filter(bot => !bot.builtin).map(async bot => {
    try {
      return [bot.id, await loadItems(bot.id)] as const;
    } catch {
      return [bot.id, [] as BotItem[]] as const;
    }
  }));
  return Object.fromEntries(entries.filter(([, items]) => items.length));
}

export async function updateItemStatus(botId: string, itemId: string, status: ItemStatus): Promise<BotItem[]> {
  const next = setItem(await loadItems(botId), itemId, { status }, new Date().toISOString());
  await activeBotStore().writeFile(botId, "items.json", serializeItems(next));
  return next;
}
