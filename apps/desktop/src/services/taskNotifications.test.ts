import { invoke } from "@tauri-apps/api/core";
import { afterEach, expect, it, vi } from "vitest";
import { notifyTask, requestTaskNotifications } from "./taskNotifications";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("uses native permission and delivery even when WebView lacks Notification", async () => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  vi.stubGlobal("Notification", undefined);
  vi.mocked(invoke).mockResolvedValueOnce(true);
  expect(await requestTaskNotifications()).toBe("");
  expect(invoke).toHaveBeenCalledWith("task_notification", { completed: null });
  await notifyTask(false, vi.fn());
  expect(invoke).toHaveBeenCalledWith("task_notification", { completed: false });
});

it("explains the macOS settings path when denied", async () => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  vi.mocked(invoke).mockResolvedValueOnce(false);
  expect(await requestTaskNotifications()).toContain("系统设置 → 通知 → AgentMatrix");
});
