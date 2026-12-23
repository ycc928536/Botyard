import { invoke } from "@tauri-apps/api/core";

export type FileReference = {
  path: string;
  line?: number;
  column?: number;
  /** Full path the agent used earlier in the conversation, tried before searching by name. */
  knownPath?: string;
};

/**
 * Opens a file (optionally at a specific line/column) in IntelliJ IDEA via the Tauri backend.
 */
export async function openInEditor(cwd: string, ref: FileReference): Promise<void> {
  await invoke("open_in_editor", {
    cwd,
    path: ref.path,
    line: ref.line ?? null,
    column: ref.column ?? null
  });
}
