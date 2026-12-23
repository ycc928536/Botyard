import { invoke } from "@tauri-apps/api/core";
import type { ChangedFile, GitFilePatch } from "../types/app";
import { normalizeChangedFiles, normalizeGitFilePatch, type ChangeMarks } from "../utils/changedFiles";

export type TaskWorktree = {
  cwd: string;
  branch: string;
};

export async function createTaskWorktree(cwd: string, taskId: string): Promise<TaskWorktree> {
  return invoke<TaskWorktree>("create_task_worktree", { cwd, taskId });
}

export async function restoreGitChanges(cwd: string, files: ChangedFile[]): Promise<void> {
  await invoke("restore_git_changes", { cwd, files });
}

export async function loadGitDiffSummary(cwd: string): Promise<ChangedFile[]> {
  try {
    const files = await invoke<unknown>("load_git_diff_summary", { cwd });
    return normalizeChangedFiles(files);
  } catch (error) {
    console.error("加载 Git 变更概览失败:", error);
    return [];
  }
}

/** Undefined when they cannot be read, for example outside a Git repository. */
export async function loadGitChangeMarks(cwd: string): Promise<ChangeMarks | undefined> {
  try {
    const marks = await invoke<unknown>("load_git_change_marks", { cwd });
    return marks && typeof marks === "object" && !Array.isArray(marks) ? marks as ChangeMarks : undefined;
  } catch (error) {
    console.error("读取 Git 变更标记失败:", error);
    return undefined;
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
