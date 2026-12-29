import { invoke } from "@tauri-apps/api/core";

/** Searches files inside the current workspace directory for `@` mentions in the composer. */
export async function searchWorkspaceFiles(cwd: string, query: string, limit = 16): Promise<string[]> {
  if (!cwd.trim()) return [];
  try {
    const result = await invoke<string[]>("search_workspace_files", { cwd, query, limit });
    return Array.isArray(result) ? result : [];
  } catch {
    return [];
  }
}
