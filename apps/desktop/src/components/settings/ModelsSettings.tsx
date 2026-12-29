import { useRef, useState } from "react";
import type { ModelProfile, RunSettings } from "../../types/app";
import { fetchModelList } from "../../services/modelList";
import { PlusIcon, SearchIcon } from "../Icons";
import { ProfileModels } from "../ProfileModels";
import { profileLabel } from "./shared";

const QUICK_PROVIDERS = [
  { name: "DeepSeek", url: "https://api.deepseek.com/anthropic" },
  { name: "月之暗面 Kimi", url: "https://api.moonshot.cn/anthropic" },
  { name: "智谱 GLM", url: "https://open.bigmodel.cn/api/anthropic" },
  { name: "通义千问 Qwen", url: "https://dashscope.aliyuncs.com/apps/anthropic" },
  { name: "OpenRouter", url: "https://openrouter.ai/api" },
  { name: "Anthropic 直连", url: "https://api.anthropic.com" },
  { name: "MiniMax", url: "https://api.minimaxi.com/anthropic" }
];

/** Show just the host of a custom endpoint; the full URL stays in the tooltip. */
function endpointLabel(baseUrl: string) {
  const url = baseUrl.trim();
  if (!url) return "Claude SDK 默认端点";
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

export function ModelsSettings({
  disabled,
  settings,
  onAdd,
  onQuickAdd,
  onDelete,
  onDuplicate,
  onEdit,
  onSelect,
  onSelectModel,
  onRemoveModel
}: {
  disabled: boolean;
  settings: RunSettings;
  onAdd: () => void;
  onQuickAdd?: (input: { name: string; baseUrl: string; apiKey: string; model: string; models: string[] }) => void;
  onDelete: (profileId: string) => void;
  onDuplicate: (profileId: string) => void;
  onEdit: (profile: ModelProfile) => void;
  onSelect: (profileId: string) => void;
  /** Uses a model of this configuration, adding it first when it is new. */
  onSelectModel: (profileId: string, model: string) => void;
  onRemoveModel: (profileId: string, model: string) => void;
}) {
  const count = settings.modelProfiles.length;
  const [quickName, setQuickName] = useState("");
  const [quickUrl, setQuickUrl] = useState("");
  const [quickKey, setQuickKey] = useState("");
  const [scanState, setScanState] = useState<{ busy: boolean; message?: string; error?: boolean }>({ busy: false });
  const keyInputRef = useRef<HTMLInputElement>(null);

  async function handleQuickScan() {
    const baseUrl = quickUrl.trim();
    const apiKey = quickKey.trim();
    if (!baseUrl || !onQuickAdd || scanState.busy) return;
    setScanState({ busy: true });
    let hostName = quickName.trim();
    if (!hostName) {
      try { hostName = new URL(baseUrl).host.replace(/^api\./, ""); } catch { hostName = "自定义服务商"; }
    }
    try {
      const models = await fetchModelList(baseUrl, apiKey);
      const firstModel = models[0] ?? "";
      onQuickAdd({ name: hostName, baseUrl, apiKey, model: firstModel, models });
      setQuickName("");
      setQuickUrl("");
      setQuickKey("");
      setScanState({ busy: false, message: `已接入「${hostName}」，扫描到 ${models.length} 个可用模型` });
    } catch (error) {
      setScanState({
        busy: false,
        error: true,
        message: `扫描失败：${error instanceof Error ? error.message : String(error)}`
      });
    }
  }

  return (
    <div className="settings-group model-profile-section">
      {onQuickAdd && (
        <section className="quick-provider-card" aria-label="快速接入服务商">
          <div className="quick-provider-copy">
            <strong>模型供应商</strong>
            <small>填写接口地址和 API key，扫描出可用模型并一键接入</small>
          </div>
          <div className="quick-provider-row">
            <label className="quick-field">
              <span>接口地址</span>
              <input
                type="url"
                aria-label="快速接入接口地址"
                placeholder="https://api.example.com/v1"
                disabled={disabled || scanState.busy}
                value={quickUrl}
                onChange={event => setQuickUrl(event.target.value)}
              />
            </label>
            <label className="quick-field">
              <span>API key</span>
              <input
                ref={keyInputRef}
                type="password"
                aria-label="快速接入 API key"
                placeholder="sk-..."
                disabled={disabled || scanState.busy}
                value={quickKey}
                onChange={event => setQuickKey(event.target.value)}
                onKeyDown={event => {
                  if (event.key === "Enter" && quickUrl.trim()) {
                    event.preventDefault();
                    void handleQuickScan();
                  }
                }}
              />
            </label>
            <button
              type="button"
              className="quick-scan-btn"
              disabled={disabled || scanState.busy || !quickUrl.trim()}
              onClick={() => { void handleQuickScan(); }}
            >
              <SearchIcon size={14} aria-hidden="true" />
              {scanState.busy ? "扫描中…" : "扫描"}
            </button>
          </div>
          <div className="quick-provider-presets" role="group" aria-label="常用服务商预设">
            {QUICK_PROVIDERS.map(preset => (
              <button
                key={preset.name}
                type="button"
                className={quickUrl.trim() === preset.url ? "active" : ""}
                disabled={disabled || scanState.busy}
                onClick={() => {
                  setQuickName(preset.name);
                  setQuickUrl(preset.url);
                  setScanState({ busy: false });
                  requestAnimationFrame(() => keyInputRef.current?.focus());
                }}
              >
                {preset.name}
              </button>
            ))}
          </div>
          {scanState.message && (
            <p className={`quick-scan-status ${scanState.error ? "error" : ""}`} role="status">
              {scanState.message}
            </p>
          )}
        </section>
      )}

      <div className="settings-group-heading model-profile-heading">
        <div>
          <div className="settings-group-title">已接入 <span>{count}</span></div>
          <small>一个配置对应一个服务商或中转站，共用地址和 Key，点模型即可切换。</small>
        </div>
        <button type="button" className="model-profile-add" disabled={disabled} onClick={onAdd}>
          <PlusIcon size={14} aria-hidden="true" />新增模型配置
        </button>
      </div>

      <div className="profile-card-list" role="list">
        {settings.modelProfiles.map((profile) => {
          const label = profileLabel(profile);
          const isActive = profile.id === settings.activeModelProfileId;
          const customEndpoint = !!profile.baseUrl.trim();
          const backup=settings.modelProfiles.find(p=>p.id===profile.failoverId);
          const missingKey = !profile.apiKey.trim();

          return (
            <article
              role="listitem"
              className={`profile-card ${isActive ? "active" : ""}`}
              data-selectable={!isActive && !disabled || undefined}
              key={profile.id}
              onClick={(event) => {
                if (isActive || disabled || (event.target as HTMLElement).closest("button, .profile-models")) return;
                onSelect(profile.id);
              }}
            >
              <span className="profile-radio" aria-hidden="true" />
              <span className="profile-avatar" aria-hidden="true">{label.slice(0, 1).toUpperCase()}</span>
              <div className="profile-card-main">
                <div className="profile-card-title">
                  <strong title={label}>{label}</strong>
                  {isActive ? <span className="profile-badge">当前启用</span> : null}
                </div>
                <div className="profile-card-meta">
                  <span className="profile-endpoint" title={profile.baseUrl.trim() || undefined}>{endpointLabel(profile.baseUrl)}</span>
                  {backup && <span className="profile-badge muted">备用 · {backup.name || backup.model}</span>}
                  {missingKey ? (
                    <span className={`profile-badge ${customEndpoint ? "warning" : "muted"}`}
                      title="请在编辑配置中填写密钥">
                      未填 Key
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="profile-card-actions">
                {!isActive ? (
                  <button aria-label={`启用 ${label}`} className="profile-enable" type="button" disabled={disabled} onClick={() => onSelect(profile.id)}>
                    启用
                  </button>
                ) : null}
                <button aria-label={`编辑 ${label}`} type="button" disabled={disabled} onClick={() => onEdit(profile)}>
                  编辑
                </button>
                <button aria-label={`复制 ${label}`} title="复制为新配置" className="icon" type="button" disabled={disabled} onClick={() => onDuplicate(profile.id)}>
                  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
                    <rect x="5.5" y="5.5" width="8.5" height="9" rx="1.7" />
                    <path d="M3.5 10H3a1.5 1.5 0 0 1-1.5-1.5V3A1.5 1.5 0 0 1 3 1.5h5.5A1.5 1.5 0 0 1 10 3v.5" />
                  </svg>
                </button>
                <button aria-label={`删除 ${label}`} title={count <= 1 ? "至少保留一个配置" : "删除配置"} className="icon danger" type="button"
                  disabled={disabled || count <= 1} onClick={() => onDelete(profile.id)}>
                  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.8 6.8v4M9.2 6.8v4" />
                  </svg>
                </button>
              </div>
              <div className="profile-card-models">
                <ProfileModels profile={profile} label={label} disabled={disabled}
                  onSelect={model => onSelectModel(profile.id, model)}
                  onAdd={model => onSelectModel(profile.id, model)}
                  onRemove={model => onRemoveModel(profile.id, model)} />
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
