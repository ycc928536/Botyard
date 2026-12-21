import { invoke } from "@tauri-apps/api/core";

function macDesktop() {
  return !!window.__TAURI_INTERNALS__ && /Mac/i.test(navigator.platform);
}

export async function requestTaskNotifications(): Promise<string> {
  if (macDesktop()) {
    const granted = await invoke<boolean>("task_notification", { completed: null });
    return granted ? "" : "请在「系统设置 → 通知 → AgentMatrix」中打开「允许通知」。";
  }
  if (!window.Notification) return "当前环境未提供系统通知接口。";
  return await Notification.requestPermission() === "granted" ? "" : "请在浏览器或系统设置中允许通知。";
}

export async function notifyTask(completed: boolean, open: () => void) {
  if (macDesktop()) {
    await invoke("task_notification", { completed });
  } else if (window.Notification?.permission === "granted") {
    const notice = new Notification(completed ? "任务已完成" : "任务失败", { body: "点击查看 AgentMatrix 会话" });
    notice.onclick = open;
  }
}
