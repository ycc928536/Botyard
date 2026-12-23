/** Only web and mail links leave the app; anything else (file:, javascript:, app routes) is refused. */
export function isSafeExternalUrl(url: string): boolean {
  return /^(https?:\/\/|mailto:)/i.test(url.trim());
}

/**
 * Opens a link in the system browser. Inside Tauri a plain <a> click would navigate the
 * app's own webview away, so links go through the shell plugin; in a plain browser
 * (dev preview, tests) a new tab is used.
 */
export async function openExternal(url: string): Promise<boolean> {
  if (!isSafeExternalUrl(url)) return false;
  try {
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      const { open } = await import("@tauri-apps/plugin-shell");
      await open(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
    return true;
  } catch {
    return false;
  }
}
