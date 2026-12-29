export type PreferredEditor = "auto" | "idea" | "cursor" | "vscode" | "zed";
export type PreferredTerminal = "auto" | "terminal" | "iterm" | "warp" | "ghostty";

const EDITOR_KEY = "am.preferredEditor";
const TERMINAL_KEY = "am.preferredTerminal";
const SOUND_KEY = "am.soundNotify";

export const EDITOR_OPTIONS: ReadonlyArray<{ value: PreferredEditor; label: string; shortLabel: string }> = [
  { value: "auto", label: "自动检测（IDEA / Cursor / VS Code / Zed）", shortLabel: "IDEA" },
  { value: "idea", label: "IntelliJ IDEA", shortLabel: "IDEA" },
  { value: "cursor", label: "Cursor", shortLabel: "Cursor" },
  { value: "vscode", label: "Visual Studio Code", shortLabel: "VS Code" },
  { value: "zed", label: "Zed", shortLabel: "Zed" }
];

export const TERMINAL_OPTIONS: ReadonlyArray<{ value: PreferredTerminal; label: string }> = [
  { value: "auto", label: "系统默认（Terminal）" },
  { value: "terminal", label: "macOS Terminal" },
  { value: "iterm", label: "iTerm2" },
  { value: "warp", label: "Warp" },
  { value: "ghostty", label: "Ghostty" }
];

export function getPreferredEditor(): PreferredEditor {
  try {
    const raw = localStorage.getItem(EDITOR_KEY);
    if (raw && EDITOR_OPTIONS.some(opt => opt.value === raw)) return raw as PreferredEditor;
  } catch { /* storage unavailable */ }
  return "auto";
}

export function setPreferredEditor(value: PreferredEditor): void {
  try {
    localStorage.setItem(EDITOR_KEY, value);
  } catch { /* ignore */ }
}

export function editorOpenButtonLabel(editor = getPreferredEditor()): string {
  const match = EDITOR_OPTIONS.find(opt => opt.value === editor);
  return `在 ${match?.shortLabel ?? "IDEA"} 中打开`;
}

export function getPreferredTerminal(): PreferredTerminal {
  try {
    const raw = localStorage.getItem(TERMINAL_KEY);
    if (raw && TERMINAL_OPTIONS.some(opt => opt.value === raw)) return raw as PreferredTerminal;
  } catch { /* storage unavailable */ }
  return "auto";
}

export function setPreferredTerminal(value: PreferredTerminal): void {
  try {
    localStorage.setItem(TERMINAL_KEY, value);
  } catch { /* ignore */ }
}

export function getSoundNotifyEnabled(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== "0";
  } catch {
    return true;
  }
}

export function setSoundNotifyEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_KEY, enabled ? "1" : "0");
  } catch { /* ignore */ }
}
