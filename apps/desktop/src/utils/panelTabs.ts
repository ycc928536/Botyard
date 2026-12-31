export type PanelTab =
  | "overview"
  | "todo"
  | "memory"
  | "botSettings"
  | "team"
  | "changes"
  | "files"
  | "terminal"
  | "plugins"
  | "run";

export const PANEL_LABELS: Record<PanelTab, string> = {
  overview: "概览",
  todo: "待办",
  memory: "记忆",
  botSettings: "Bot 设置",
  team: "分工",
  changes: "审查",
  files: "文件",
  terminal: "终端",
  plugins: "插件",
  run: "运行详情",
};

export function panelTabs(input: {
  kind: "thread" | "team" | "bot"; hasProject: boolean; changedFiles: number;
  hasItems?: boolean; hasMemory?: boolean;
}): PanelTab[] {
  const { kind, hasProject, changedFiles, hasItems, hasMemory } = input;
  const tabs: PanelTab[] = ["overview"];
  if (kind === "bot") {
    if (hasItems) tabs.push("todo");
    if (hasMemory) tabs.push("memory");
    tabs.push("botSettings");
  }
  if (kind === "team") tabs.push("team");
  if (hasProject) {
    if (kind !== "bot" || changedFiles > 0) tabs.push("changes");
    tabs.push("files");
    tabs.push("terminal");
  }
  tabs.push("plugins");
  tabs.push("run");
  return tabs;
}

export type PanelState = { open: boolean; tab: PanelTab };

const STORAGE_KEY = "botyard.panel.v2";
const LEGACY_KEY = "am.sidePanel";
const LEGACY_TABS: Record<string, PanelTab> = { items: "todo", activity: "run", settings: "botSettings", memory: "memory" };
const DEFAULT_STATE: PanelState = { open: true, tab: "overview" };

function isPanelTab(value: unknown): value is PanelTab {
  return typeof value === "string" && value in PANEL_LABELS;
}

export function loadPanelState(): PanelState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw !== null) {
      const data: unknown = JSON.parse(raw);
      const open = (data as { open?: unknown })?.open;
      const tab = (data as { tab?: unknown })?.tab;
      return typeof open === "boolean" && isPanelTab(tab) ? { open, tab } : DEFAULT_STATE;
    }
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy !== null) {
      const data: unknown = JSON.parse(legacy);
      const open = (data as { open?: unknown })?.open;
      const tab = (data as { tab?: unknown })?.tab;
      if (typeof open === "boolean" && typeof tab === "string" && tab in LEGACY_TABS) {
        return { open, tab: LEGACY_TABS[tab]! };
      }
      return DEFAULT_STATE;
    }
  } catch { /* Storage may be unavailable or hold invalid JSON. */ }
  return DEFAULT_STATE;
}

export function savePanelState(state: PanelState): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* Storage may be unavailable. */ }
}

export function resolveTab(tabs: PanelTab[], wanted: PanelTab): PanelTab {
  return tabs.includes(wanted) ? wanted : tabs[0]!;
}
