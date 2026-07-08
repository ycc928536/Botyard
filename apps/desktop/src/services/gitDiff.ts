import { invoke } from "@tauri-apps/api/core";
import type { ChangedFile, GitFilePatch } from "../types/app";

export async function loadGitDiffSummary(cwd: string): Promise<ChangedFile[]> {
  try {
    const files = await invoke<unknown>("load_git_diff_summary", { cwd });
    return normalizeChangedFiles(files);
  } catch {
    return [];
  }
}

export async function loadGitFilePatch(
  cwd: string,
  path: string,
  status: ChangedFile["status"] = "unstaged"
): Promise<GitFilePatch> {
  try {
    const patch = await invoke<unknown>("load_git_file_patch", { cwd, path, status });
    return normalizeGitFilePatch(patch);
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "无法读取文件 patch");
  }
}

function normalizeGitFilePatch(value: unknown): GitFilePatch {
  if (typeof value === "string") {
    return { sections: [{ title: "变更", patch: value }] };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { sections: [] };
  }

  const sections = (value as { sections?: unknown }).sections;
  if (!Array.isArray(sections)) {
    return { sections: [] };
  }

  return {
    sections: sections.flatMap((section) => {
      if (!section || typeof section !== "object" || Array.isArray(section)) return [];
      const record = section as Record<string, unknown>;
      if (typeof record.title !== "string" || typeof record.patch !== "string") return [];
      return [{ title: record.title, patch: record.patch }];
    })
  };
}

function normalizeChangedFiles(value: unknown): ChangedFile[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((file) => {
    if (!file || typeof file !== "object" || Array.isArray(file)) return [];
    const record = file as Record<string, unknown>;
    if (typeof record.path !== "string") return [];

    return [{
      path: record.path,
      plus: typeof record.plus === "number" ? record.plus : 0,
      minus: typeof record.minus === "number" ? record.minus : 0,
      ...(isChangedFileStatus(record.status) ? { status: record.status } : {})
    }];
  });
}

function isChangedFileStatus(value: unknown): value is ChangedFile["status"] {
  return value === "unstaged" || value === "staged" || value === "mixed" || value === "untracked";
}
