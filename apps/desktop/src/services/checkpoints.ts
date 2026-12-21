import { invoke } from "@tauri-apps/api/core";

export function beginCheckpoint(cwd: string): Promise<string> {
  return invoke<string>("begin_checkpoint", { cwd });
}

export function finishCheckpoint(cwd: string, id: string): Promise<void> {
  return invoke<void>("finish_checkpoint", { cwd, id });
}

export function restoreCheckpoint(cwd: string, id: string): Promise<void> {
  return invoke<void>("restore_checkpoint", { cwd, id });
}
