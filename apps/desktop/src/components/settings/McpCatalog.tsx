import { ExternalLink } from "../ExternalLink";
import { useEscape } from "./useEscape";
import { useEffect, useMemo, useState } from "react";
import { mcpCatalog, mcpCategories, buildMcpTemplate, type McpCatalogEntry } from "../../data/mcpCatalog";
import type { McpTemplate } from "../../data/mcpCatalog";

type RegistryPackage = {
  registryType?: string;
  identifier?: string;
  version?: string;
  transport?: { type?: string };
};

type RegistryServerRecord = {
  server?: {
    name?: string;
    title?: string;
    description?: string;
    homepage?: string;
    packages?: RegistryPackage[];
    remotes?: Array<{ type?: string; url?: string }>;
    tags?: string[];
  };
  _meta?: unknown;
};

const REGISTRY_URL = "https://registry.modelcontextprotocol.io/v0.1/servers";

function entryFromRegistry(raw: RegistryServerRecord): McpCatalogEntry | null {
  const sv = raw.server;
  if (!sv) return null;
  const packages = Array.isArray(sv.packages) ? sv.packages : [];
  const stdioPkg = packages.find((pkg) => pkg?.transport?.type === "stdio");
  const name = sv.title || sv.name || stdioPkg?.identifier || sv.remotes?.[0]?.url || "未命名 server";
  const description = sv.description ?? "来自官方 MCP Registry 的 server。";

  if (stdioPkg?.identifier) {
    const isNpm = stdioPkg.registryType === "npm";
    return {
      id: sv.name ?? stdioPkg.identifier,
      name,
      description,
      category: "工具",
      command: isNpm ? "npx" : "uvx",
      args: isNpm ? ["-y", stdioPkg.identifier] : [stdioPkg.identifier],
      envSchema: [],
      homepage: sv.homepage ?? sv.remotes?.[0]?.url,
      tags: sv.tags ?? []
    };
  }

  if (sv.remotes?.length) {
    return {
      id: sv.name ?? sv.remotes[0].url ?? name,
      name,
      description,
      category: "远程",
      command: "",
      args: [],
      envSchema: [],
      remote: true,
      homepage: sv.remotes[0].url,
      tags: sv.tags ?? []
    };
  }

  return null;
}

async function fetchRegistryServers(): Promise<McpCatalogEntry[]> {
  const collected: McpCatalogEntry[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;

  for (let page = 0; page < 6; page += 1) {
    const url = cursor ? `${REGISTRY_URL}?cursor=${encodeURIComponent(cursor)}` : REGISTRY_URL;
    const response = await fetch(url, { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`Registry 返回 ${response.status}`);
    const json = await response.json() as { servers?: RegistryServerRecord[]; metadata?: { nextCursor?: string } };
    for (const item of json.servers ?? []) {
      const entry = entryFromRegistry(item);
      if (entry && !seen.has(entry.id)) {
        seen.add(entry.id);
        collected.push(entry);
      }
    }
    cursor = json.metadata?.nextCursor;
    if (!cursor) break;
  }

  return collected;
}

export function McpCatalog({
  onClose,
  onUseTemplate
}: {
  onClose: () => void;
  onUseTemplate: (template: McpTemplate) => void;
}) {
  useEscape(onClose);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [mode, setMode] = useState<"curated" | "registry">("curated");
  const [remote, setRemote] = useState<McpCatalogEntry[] | null>(null);
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (mode !== "registry" || remote !== null) return;
    let cancelled = false;
    setRemoteLoading(true);
    setRemoteError(null);
    fetchRegistryServers()
      .then((entries) => { if (!cancelled) setRemote(entries); })
      .catch((error: unknown) => {
        if (!cancelled) setRemoteError(error instanceof Error ? error.message : "无法连接官方市场");
      })
      .finally(() => { if (!cancelled) setRemoteLoading(false); });
    return () => { cancelled = true; };
  }, [mode, remote, attempt]);

  const unreachable = mode === "registry" && remoteError !== null;
  const showCurated = mode === "curated" || unreachable;
  const baseList = showCurated ? mcpCatalog : (remote ?? []);

  const categories = useMemo(() => {
    if (!showCurated) {
      return Array.from(new Set(baseList.map((entry) => entry.category))).sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
    }
    return mcpCategories;
  }, [showCurated, baseList]);

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return baseList.filter((entry) => {
      if (category && entry.category !== category) return false;
      if (!normalized) return true;
      const haystack = [
        entry.name,
        entry.description,
        entry.category,
        ...(entry.tags ?? [])
      ].join(" ").toLowerCase();
      return haystack.includes(normalized);
    });
  }, [baseList, query, category]);

  const requiredEnv = (entry: McpCatalogEntry) =>
    entry.envSchema.filter((variable) => variable.required).length;

  return (
    <div className="catalog-backdrop" role="presentation" onMouseDown={onClose}>
      <div
        aria-label="MCP 目录"
        className="catalog-modal"
        role="dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="catalog-modal-head">
          <div>
            <span>发现 MCP Servers</span>
            <h3>MCP Servers</h3>
            <small>一键添加 Model Context Protocol server</small>
          </div>
          <button type="button" aria-label="关闭目录" onClick={onClose}>×</button>
        </header>

        <div className="catalog-mode-switch">
          <button
            type="button"
            className={mode === "curated" ? "active" : ""}
            onClick={() => { setMode("curated"); setCategory(null); }}
          >
            精选目录
          </button>
          <button
            type="button"
            className={mode === "registry" ? "active" : ""}
            onClick={() => { setMode("registry"); setCategory(null); }}
          >
            官方市场
          </button>
        </div>

        <div className="catalog-toolbar">
          <input
            aria-label="搜索 MCP"
            className="catalog-search"
            placeholder={mode === "registry" ? "搜索官方市场的 server…" : "搜索 server、分类或标签…"}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="catalog-chips">
            <button
              type="button"
              className={category === null ? "catalog-chip active" : "catalog-chip"}
              onClick={() => setCategory(null)}
            >
              全部
            </button>
            {categories.map((item) => (
              <button
                key={item}
                type="button"
                className={category === item ? "catalog-chip active" : "catalog-chip"}
                onClick={() => setCategory(item)}
              >
                {item}
              </button>
            ))}
          </div>
        </div>

        {unreachable ? (
          <div className="catalog-fallback-note">
            <span>无法连接官方市场，当前显示精选目录</span>
            <button type="button" onClick={() => { setRemoteError(null); setCategory(null); setAttempt((count) => count + 1); }}>重试</button>
          </div>
        ) : null}
        {mode === "registry" && remoteLoading ? (
          <p className="empty-state">正在从官方市场加载 server 列表…</p>
        ) : null}

        <div className="catalog-grid">
          {!remoteLoading && filtered.length === 0 ? (
            <p className="empty-state">没有匹配的 server。</p>
          ) : (
            filtered.map((entry) => {
              const needsKey = requiredEnv(entry) > 0;
              return (
                <article className="catalog-card" key={entry.id}>
                  <div className="catalog-card-head">
                    <strong>{entry.name}</strong>
                    <span className="catalog-card-cat">{entry.category}</span>
                  </div>
                  <p className="catalog-card-desc">{entry.description}</p>
                  <div className="catalog-card-meta">
                    {entry.remote ? (
                      <span className="catalog-badge warn">远程型·暂不支持</span>
                    ) : needsKey ? (
                      <span className="catalog-badge warn">需 API Key</span>
                    ) : (
                      <span className="catalog-badge ok">无需密钥</span>
                    )}
                    {!entry.remote ? (
                      <span className="catalog-badge muted">{entry.args.length} 参数</span>
                    ) : null}
                  </div>
                  <div className="catalog-card-actions">
                    <button
                      type="button"
                      className="catalog-add-btn"
                      disabled={entry.remote}
                      title={entry.remote ? "当前版本仅支持 stdio 型 server" : undefined}
                      onClick={() => {
                        if (entry.remote) return;
                        onUseTemplate(buildMcpTemplate(entry));
                        onClose();
                      }}
                    >
                      {entry.remote ? "暂不支持" : "添加"}
                    </button>
                    {entry.homepage ? (
                      <ExternalLink className="catalog-link" href={entry.homepage}>
                        详情
                      </ExternalLink>
                    ) : null}
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
