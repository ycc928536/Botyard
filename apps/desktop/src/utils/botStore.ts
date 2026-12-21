import { invoke } from "@tauri-apps/api/core";

export type BotRecord = {
  id: string;
  botJson: Record<string, unknown>;
  soul: string;
  memory: string;
  /** Absolute home directory; only present when the bot lives on disk. */
  path?: string;
};

/** Persistence for custom bots: disk homes under ~/.agentmatrix/bots in Tauri, localStorage in a plain browser. */
export type BotStore = {
  readonly persistent: boolean;
  list(): Promise<BotRecord[]>;
  /** `memory: null` keeps an existing MEMORY.md (it is shared with the agent). */
  save(id: string, botJson: Record<string, unknown>, soul: string, memory: string | null): Promise<string | undefined>;
  remove(id: string): Promise<void>;
  readFile(id: string, rel: string): Promise<string | null>;
  writeFile(id: string, rel: string, content: string): Promise<void>;
};

export const legacyKey = "codebench.bots.v1";
const filesKey = "codebench.botfiles.v1";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

type DiskBot = { id: string; bot_json: Record<string, unknown>; soul: string; memory: string; path: string };

export const tauriBotStore: BotStore = {
  persistent: true,
  async list() {
    const bots = (await invoke<DiskBot[] | null>("list_bots")) ?? [];
    return bots.map(bot => ({ id: bot.id, botJson: bot.bot_json, soul: bot.soul, memory: bot.memory, path: bot.path }));
  },
  async save(id, botJson, soul, memory) {
    return invoke<string>("save_bot", { id, botJson, soul, memory });
  },
  async remove(id) {
    await invoke("delete_bot", { id });
  },
  async readFile(id, rel) {
    return (await invoke<string | null>("read_bot_file", { id, rel })) ?? null;
  },
  async writeFile(id, rel, content) {
    await invoke("write_bot_file", { id, rel, content });
  }
};

type LegacyRecord = { id: string; name: string; instructions: string; memory: string; [key: string]: unknown };

function readLegacy(): LegacyRecord[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(legacyKey) ?? "[]");
    return Array.isArray(value) ? value.filter((item): item is LegacyRecord => !!item && typeof item === "object") : [];
  } catch {
    return [];
  }
}

function readFiles(): Record<string, Record<string, string>> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(filesKey) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, Record<string, string>> : {};
  } catch {
    return {};
  }
}

function setItem(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    throw new Error("助手保存失败，请检查本地存储权限和剩余空间。");
  }
}

/** Browser/dev fallback with the same surface as the disk store. */
export const localBotStore: BotStore = {
  persistent: false,
  async list() {
    return readLegacy().map(({ id, name, instructions, memory, ...rest }) => ({
      id, soul: instructions, memory, botJson: { id, name, ...rest }
    }));
  },
  async save(id, botJson, soul, memory) {
    const records = readLegacy();
    const index = records.findIndex(record => record.id === id);
    const next = {
      ...botJson, id, name: String(botJson.name ?? ""), instructions: soul,
      memory: memory ?? records[index]?.memory ?? ""
    } as LegacyRecord;
    if (index >= 0) records[index] = next; else records.push(next);
    setItem(legacyKey, records);
    return undefined;
  },
  async remove(id) {
    setItem(legacyKey, readLegacy().filter(record => record.id !== id));
    const files = readFiles();
    delete files[id];
    setItem(filesKey, files);
  },
  async readFile(id, rel) {
    const record = readLegacy().find(item => item.id === id);
    if (rel === "MEMORY.md") return record?.memory ?? null;
    if (rel === "SOUL.md") return record?.instructions ?? null;
    return readFiles()[id]?.[rel] ?? null;
  },
  async writeFile(id, rel, content) {
    const records = readLegacy();
    const record = records.find(item => item.id === id);
    if (rel === "MEMORY.md" && record) {
      record.memory = content;
      setItem(legacyKey, records);
      return;
    }
    const files = readFiles();
    files[id] = { ...files[id], [rel]: content };
    setItem(filesKey, files);
  }
};

export function activeBotStore(): BotStore {
  return isTauriRuntime() ? tauriBotStore : localBotStore;
}
