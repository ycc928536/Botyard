import type { ModelProfile, Project, RunSettings, RunStatus, ThreadItem } from "../types/app";

export function findThread(projects: Project[], threadId: string): ThreadItem {
  return projects.flatMap((project) => project.threads).find((thread) => thread.id === threadId) ?? projects[0].threads[0];
}

export function findProjectByThread(projects: Project[], threadId: string): Project {
  return projects.find((project) => project.threads.some((thread) => thread.id === threadId)) ?? projects[0];
}

export function activeModelProfile(settings: RunSettings): ModelProfile {
  return settings.modelProfiles.find((profile) => profile.id === settings.activeModelProfileId) ?? settings.modelProfiles[0];
}

export function modelLabel(settings: RunSettings): string {
  const profile = activeModelProfile(settings);
  return profile.name.trim() || profile.model.trim() || "SDK 默认";
}

export function getStatusLabel(status: RunStatus): string {
  switch (status) {
    case "queued":
      return "排队中";
    case "running":
      return "运行中";
    case "complete":
      return "已完成";
    case "error":
      return "错误";
    case "cancelled":
      return "已取消";
    case "idle":
      return "就绪";
    default:
      return status;
  }
}

export function projectNameFromPath(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

/** Alias of {@link projectNameFromPath}: extracts the last path segment. */
export const fileNameFromPath = projectNameFromPath;

export function projectIdFromPath(path: string): string {
  return `project-${path.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || Date.now()}`;
}

export function selectedDialogPath(value: string | string[] | null): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.find((item) => item.trim().length > 0);
  return undefined;
}

export async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, timeoutMessage: string): Promise<T> {
  let timer: number | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
      })
    ]);
  } finally {
    if (timer !== undefined) {
      window.clearTimeout(timer);
    }
  }
}

/** "850ms" · "4.2s" · "38s" · "2m 05s" */
export function formatElapsed(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  const minutes = Math.floor(ms / 60_000);
  return `${minutes}m ${String(Math.round((ms % 60_000) / 1000)).padStart(2, "0")}s`;
}
