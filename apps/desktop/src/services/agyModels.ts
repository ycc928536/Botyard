import { invoke } from "@tauri-apps/api/core";

export type AgyModel = { id: string; name: string };

const KEY = "codebench.agyModels";
const FRESH_MS = 60 * 60_000;

let pending: Promise<AgyModel[]> | undefined;

function read(): { at: number; models: AgyModel[] } | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (typeof saved?.at !== "number" || !Array.isArray(saved.models)) return undefined;
    const models = saved.models.filter((m: AgyModel) => typeof m?.id === "string" && typeof m.name === "string");
    return models.length ? { at: saved.at, models } : undefined;
  } catch { return undefined; }
}

/** The list from last time. agy needs over ten seconds online to produce it, so nobody should wait for it twice. */
export function savedAgyModels(): AgyModel[] {
  return read()?.models ?? [];
}

/** Asks agy for its models, unless the saved list is recent. Callers at the same time share one request. */
export function loadAgyModels(): Promise<AgyModel[]> {
  const saved = read();
  if (saved && Math.abs(Date.now() - saved.at) < FRESH_MS) return Promise.resolve(saved.models);
  return pending ??= invoke<AgyModel[]>("agy_model_list").then(list => {
    const models = list ?? [];
    if (models.length) {
      try { localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), models })); } catch { /* only a cache */ }
    }
    return models;
  }).finally(() => { pending = undefined; });
}
