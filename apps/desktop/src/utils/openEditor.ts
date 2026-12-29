import { invoke } from "@tauri-apps/api/core";
import { getPreferredEditor, getPreferredTerminal, type PreferredEditor, type PreferredTerminal } from "./toolPreferences";

export type FileReference = {
  path: string;
  line?: number;
  column?: number;
  /** Full path the agent used earlier in the conversation, tried before searching by name. */
  knownPath?: string;
};

/**
 * Opens a file (optionally at a specific line/column) in the user's preferred external editor.
 */
export async function openInEditor(cwd: string, ref: FileReference, editor?: PreferredEditor): Promise<void> {
  const chosen = editor ?? getPreferredEditor();
  await invoke("open_in_editor", {
    cwd,
    path: ref.path,
    line: ref.line ?? null,
    column: ref.column ?? null,
    ...(chosen !== "auto" ? { app: chosen } : {})
  });
}

/** Opens the workspace or worktree directory in the user's preferred local terminal application. */
export async function openInTerminal(cwd: string, terminal?: PreferredTerminal): Promise<void> {
  const chosen = terminal ?? getPreferredTerminal();
  await invoke("open_in_terminal", {
    cwd,
    ...(chosen !== "auto" ? { app: chosen } : {})
  });
}

/** Opens the workspace or worktree directory in the user's preferred external code editor. */
export async function openWorkspaceInEditor(cwd: string, editor?: PreferredEditor): Promise<void> {
  const chosen = editor ?? getPreferredEditor();
  await invoke("open_directory", {
    cwd,
    target: "editor",
    ...(chosen !== "auto" ? { app: chosen } : {})
  });
}

/** Reveals the workspace or worktree directory in the OS file manager (Finder / Explorer). */
export async function revealDirectory(cwd: string): Promise<void> {
  await invoke("open_directory", { cwd, target: "finder" });
}
