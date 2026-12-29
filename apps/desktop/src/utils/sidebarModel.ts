import type { Project, ThreadItem } from "../types/app";

export type SidebarMode = "projects" | "bots";

function isBotChat(chat: ThreadItem): boolean {
  return !!(chat.team || chat.botMain || chat.botId);
}

export function modeOfThread(projects: Project[], chats: ThreadItem[], threadId: string): SidebarMode {
  if (projects.some(project => project.threads.some(t => t.id === threadId))) return "projects";
  const chat = chats.find(c => c.id === threadId);
  return chat && isBotChat(chat) ? "bots" : "projects";
}

export function looseChats(chats: ThreadItem[]): ThreadItem[] {
  return chats.filter(chat => !isBotChat(chat));
}

function threadsForMode(mode: SidebarMode, projects: Project[], chats: ThreadItem[]): ThreadItem[] {
  return mode === "projects"
    ? [...projects.flatMap(project => project.threads), ...looseChats(chats)]
    : chats.filter(isBotChat);
}

const LAST_THREAD_KEY = "botyard.lastThread.v1";

export function loadLastThreads(): Partial<Record<SidebarMode, string>> {
  try {
    const raw = localStorage.getItem(LAST_THREAD_KEY);
    if (!raw) return {};
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== "object") return {};
    const result: Partial<Record<SidebarMode, string>> = {};
    for (const mode of ["projects", "bots"] as const) {
      const value = (data as Record<string, unknown>)[mode];
      if (typeof value === "string") result[mode] = value;
    }
    return result;
  } catch { return {}; }
}

export function rememberThread(mode: SidebarMode, id: string): void {
  const current = loadLastThreads();
  current[mode] = id;
  try { localStorage.setItem(LAST_THREAD_KEY, JSON.stringify(current)); } catch { /* Storage may be unavailable. */ }
}

export function threadForMode(mode: SidebarMode, last: string | undefined, projects: Project[], chats: ThreadItem[]): string | undefined {
  const pool = threadsForMode(mode, projects, chats);
  if (last && pool.some(t => t.id === last)) return last;
  return pool[0]?.id;
}
