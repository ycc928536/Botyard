import type { JsonValue, SkillCatalog, SkillMarketRequest } from "@app/protocol";
import type { AgentClient } from "./agentClient";

const KEEP_MS = 10 * 60_000;
const REFRESH_MS = 60_000;

export async function marketRequest<T>(client: AgentClient, request: SkillMarketRequest): Promise<T> {
  if (!client.control) throw new Error("需要在桌面端使用技能市场");
  return await client.control(crypto.randomUUID(), "skill_market", request as unknown as JsonValue) as unknown as T;
}

// Kept here because the sidecar exits when idle, and GitHub allows only 60 requests an hour.
let cached: { at: number; catalog: SkillCatalog } | undefined;
let loading: Promise<SkillCatalog> | undefined;

export function clearCatalogCache(): void {
  cached = undefined;
  loading = undefined;
}

export function loadCatalog(client: AgentClient, options: { refresh?: boolean } = {}): Promise<SkillCatalog> {
  if (cached && Date.now() - cached.at < (options.refresh ? REFRESH_MS : KEEP_MS)) return Promise.resolve(cached.catalog);
  loading ??= marketRequest<SkillCatalog>(client, { operation: "catalog" }).then(catalog => {
    if (!catalog || !Array.isArray(catalog.skills)) throw new Error("官方目录数据异常");
    cached = { at: Date.now(), catalog };
    return catalog;
  }).finally(() => { loading = undefined; });
  return loading;
}
