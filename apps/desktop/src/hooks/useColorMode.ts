import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { AppearanceColorMode } from "../types/app";

export function useColorMode(preference: AppearanceColorMode) {
  const media = useMemo(() => {
    if (preference !== "system" || typeof window === "undefined") return;
    return window.matchMedia?.("(prefers-color-scheme: dark)");
  }, [preference]);
  const subscribe = useCallback((onChange: () => void) => {
    media?.addEventListener("change", onChange);
    return () => media?.removeEventListener("change", onChange);
  }, [media]);
  const dark = useSyncExternalStore(subscribe, () => media?.matches ?? false, () => false);
  return preference === "system" ? (dark ? "dark" : "light") : preference;
}
