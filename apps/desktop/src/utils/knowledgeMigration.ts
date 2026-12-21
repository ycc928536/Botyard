import { invoke as tauriInvoke } from "@tauri-apps/api/core";

/** Where the removed project-notes feature stored its text, one key per project. */
export const legacyKnowledgeKey = (projectId: string) => "codebench.knowledge.v1." + projectId;

const HEADING = "## 项目笔记（自工作台迁移）";

export type PendingKnowledge = {
  projectId: string;
  projectName: string;
  path: string;
  notes: string;
};

type InvokeFn = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

/**
 * Legacy notes still on disk that belong to a project we can write into.
 * Projects without a folder are skipped: there is nowhere to put a CLAUDE.md.
 */
export function pendingKnowledgeNotes(
  projects: { id: string; name: string; path?: string }[]
): PendingKnowledge[] {
  return projects.flatMap(project => {
    if (!project.path) return [];
    let notes: string | null = null;
    try {
      notes = localStorage.getItem(legacyKnowledgeKey(project.id));
    } catch {
      return [];
    }
    return notes?.trim()
      ? [{ projectId: project.id, projectName: project.name, path: project.path, notes: notes.trim() }]
      : [];
  });
}

/**
 * Appends one project's notes to its CLAUDE.md, never overwriting what is already there.
 * The legacy key is dropped only after the write succeeds, so a failure keeps the data.
 */
export async function appendToClaudeMd(
  entry: PendingKnowledge,
  invoke: InvokeFn = tauriInvoke as InvokeFn
): Promise<void> {
  let existing = "";
  try {
    existing = (await invoke("read_file", { cwd: entry.path, path: "CLAUDE.md" }) as string) ?? "";
  } catch {
    // No CLAUDE.md yet; it gets created below.
  }
  const section = [HEADING, "", entry.notes, ""].join("\n");
  const content = existing.trim()
    ? existing.replace(/\s*$/u, "") + "\n\n" + section
    : section;
  await invoke("write_file", { cwd: entry.path, path: "CLAUDE.md", content });
  discardKnowledgeNote(entry.projectId);
}

/** Forgets a legacy note without writing it anywhere. */
export function discardKnowledgeNote(projectId: string): void {
  try {
    localStorage.removeItem(legacyKnowledgeKey(projectId));
  } catch {
    // Nothing to do when local storage is unavailable.
  }
}
