import { getCurrentWebview } from "@tauri-apps/api/webview";

import type { AppearanceSettings } from "../types/app";
import { isTauriRuntime } from "./botStore";

const scales: Record<AppearanceSettings["fontSize"], number> = { xsmall: 0.8, small: 0.9, normal: 1, large: 1.1 };

export const uiScale = (size: AppearanceSettings["fontSize"]) => scales[size] ?? 1;

/** Most font sizes in the stylesheets are fixed pixels, so the text size setting zooms the whole webview. */
export async function applyUiScale(size: AppearanceSettings["fontSize"]): Promise<void> {
  if (isTauriRuntime()) await getCurrentWebview().setZoom(uiScale(size));
}
