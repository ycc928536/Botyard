import { ModelReliability } from "./ModelReliability";
import { ProfileModels, ProfileModelsField } from "./ProfileModels";
import { useState, useEffect, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AgentPicker, AgyAgentIcon, CodexAgentIcon } from "./AgentPicker";
import { CheckIcon, ChevronDownIcon } from "./Icons";
import { loadAgyModels, savedAgyModels, type AgyModel } from "../services/agyModels";
import type { ModelProfile, RunSettings, RunSettingsUpdater, Runtime } from "../types/app";
import {
  profileLabel, draftFromProfile, editProfile,
  profileModels,
  selectModel,
  selectProfile,
  addProfile,
  type ProfileDraft
} from "./settings/shared";

type ModelSwitchDialogProps = {
  anchorRect?: DOMRect | null;
  initialEditId?: string;
  runtime: Runtime;
  standalone: boolean;
  team?: boolean;
  botModel?: string;
  codexModel?: string;
  codexDefault?: string;
  codexEffort?: string;
  agyModel?: string;
  onRuntimeChange: (value: Runtime) => void;
  onCodexChange: (model: string, effort: string) => void;
  onAgyChange: (model: string) => void;
  settings: RunSettings;
  disabled?: boolean;
  onChange: (updater: RunSettingsUpdater) => void;
  onApplied?: () => void;
  onClose: () => void;
  onManage: () => void;
};

const emptyNewProfile = {
  fallbackModel: "",
  name: "",
  model: "",
  baseUrl: "",
  apiKey: ""
};

const AGY_STRENGTH_LABELS: Record<string, string> = { low: "低", medium: "中", high: "高", xhigh: "最高" };

/** Collapses an agy model list into one row per base model, keeping only the strength variants it actually has. */
function groupAgyModels(models: AgyModel[]) {
  const groups = new Map<string, { baseName: string; variants: { strength: string; id: string; name: string }[] }>();
  for (const m of models) {
    const strength = /-(low|medium|high|xhigh)$/i.exec(m.id)?.[1].toLowerCase() ?? "";
    const baseId = strength ? m.id.slice(0, -(strength.length + 1)) : m.id;
    const baseName = m.name.replace(/\s*\((?:Low|Medium|High|XHigh)\)\s*$/i, "").trim() || baseId;
    const group = groups.get(baseId) ?? { baseName, variants: [] };
    group.variants.push({ strength, id: m.id, name: m.name });
    groups.set(baseId, group);
  }
  const order = Object.keys(AGY_STRENGTH_LABELS);
  return [...groups.entries()].map(([baseId, group]) => ({
    baseId, ...group, variants: group.variants.sort((a, b) => order.indexOf(a.strength) - order.indexOf(b.strength))
  }));
}

function profileHost(profile: Pick<ModelProfile, "baseUrl">) {
  const url = profile.baseUrl.trim();
  if (!url) return "SDK 默认端点";
  try { return new URL(url).host || url; } catch { return url; }
}

/** Crisp vendor glyph matched by model ID or provider hint, inspired by Mira's model menu. */
export function ModelVendorIcon({ modelId }: { modelId: string }) {
  const id = modelId.toLowerCase();
  if (id.includes("claude") || id.includes("anthropic")) {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M9.6 5.2 4.5 18.8h2.6l1.1-3.1h4.1l1.1 3.1h2.7L11 5.2H9.6Zm-.7 8.4 1.3-3.9 1.4 3.9H8.9ZM16.8 5.2l4.2 13.6h-2.6L14.2 5.2h2.6Z" fill="currentColor" />
      </svg>
    );
  }
  if (id.includes("gpt") || id.includes("codex") || /^o[134](-|$)/.test(id)) {
    return <CodexAgentIcon />;
  }
  if (id.includes("gemini") || id.includes("agy")) {
    return <AgyAgentIcon />;
  }
  if (id.includes("deepseek")) {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M4.5 14.2c1.4-4.2 5.4-6.7 9.8-5.9 2.4.4 4.3 1.9 5.2 4-1.4.4-2.5 1.3-3.1 2.6-2.1 2.6-6.2 3.4-9.5 1.9-1-.5-1.8-1.4-2.4-2.6Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
        <circle cx="14.5" cy="11.2" r="1.2" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 3.5 19.2 7.7v8.6L12 20.5l-7.2-4.2V7.7L12 3.5Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M12 12v8.5M12 12l7.2-4.3M12 12 4.8 7.7" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  );
}

function KeyGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8.5" cy="15.5" r="4.5" />
      <path d="M11.8 12.2 19.5 4.5M16.5 7.5l2.5 2.5M14 10l2 2" />
    </svg>
  );
}

function SearchGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.8-3.8" />
    </svg>
  );
}

function EditGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden="true">
      <path d="m3 10 8-8 3 3-8 8-4 1zM9 4l3 3" />
    </svg>
  );
}

function computePopoverStyle(anchorRect?: DOMRect | null): CSSProperties | undefined {
  if (!anchorRect || anchorRect.width <= 0 || anchorRect.height <= 0 || typeof window === "undefined") {
    return undefined;
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const popoverWidth = Math.min(520, vw - 32);
  const openAbove = anchorRect.top > vh * 0.42;
  const vertical: CSSProperties = openAbove
    ? { bottom: Math.max(16, Math.min(vh - 160, vh - anchorRect.top + 8)) }
    : { top: Math.max(16, Math.min(vh - 200, anchorRect.bottom + 8)) };

  // Align left-to-left when triggered from the composer's bottom-left bar (Mira style),
  // and right-to-right when triggered from right-side controls (split pane).
  if (anchorRect.left + anchorRect.width / 2 < vw * 0.55) {
    const left = Math.max(16, Math.min(anchorRect.left, vw - popoverWidth - 16));
    return { position: "fixed", left, ...vertical, margin: 0 };
  }
  const rawRight = Math.max(16, vw - anchorRect.right);
  const maxRight = Math.max(16, vw - popoverWidth - 16);
  return { position: "fixed", right: Math.min(rawRight, maxRight), ...vertical, margin: 0 };
}

export function ModelSwitchDialog(props: ModelSwitchDialogProps) {
  const { settings, disabled = false, onChange, onClose, onManage, runtime, anchorRect } = props;
  const [page, setPage] = useState(runtime);
  const [search, setSearch] = useState("");
  const [viewedProfileId, setViewedProfileId] = useState<string>(settings.activeModelProfileId);
  const [providerMenuOpen, setProviderMenuOpen] = useState(false);
  const [model, setModel] = useState(props.codexModel || "");
  const [effort, setEffort] = useState(props.codexEffort || "");
  const [models, setModels] = useState<string[]>([]);
  const [agyModel, setAgyModel] = useState(props.agyModel || "");
  const [agyModels, setAgyModels] = useState(savedAgyModels);
  const [agyLoading, setAgyLoading] = useState(false);
  const [agyError, setAgyError] = useState<string>();

  useEffect(() => {
    setSearch("");
    setProviderMenuOpen(false);
  }, [page]);

  useEffect(() => {
    if (page !== "codex") return;
    void invoke<string[]>("codex_model_list").then(list => setModels(list || [])).catch(() => setModels([]));
  }, [page]);

  // A model chosen earlier stays visible even when the list lacks it or has not arrived.
  const agyGroups = groupAgyModels(!agyModel || agyModels.some(m => m.id === agyModel)
    ? agyModels : [...agyModels, { id: agyModel, name: agyModel }]);

  function refreshAgyModels() {
    setAgyLoading(true);
    setAgyError(undefined);
    void loadAgyModels()
      .then(list => { if (list.length) setAgyModels(list); setAgyLoading(false); })
      .catch(error => { setAgyError(String(error)); setAgyLoading(false); });
  }

  useEffect(() => {
    refreshAgyModels();
  }, []);

  const sdk = page === "sdk";
  const isAgy = page === "agy";

  function apply() {
    if (page === "codex") props.onCodexChange(model.trim(), effort);
    else if (isAgy) props.onAgyChange(agyModel);
    props.onRuntimeChange(page);
    props.onApplied?.();
    onClose();
  }

  const initial = settings.modelProfiles.find(item => item.id === props.initialEditId);
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(!!initial);
  const [newProfile, setNewProfile] = useState<ProfileDraft>(() => initial ? draftFromProfile(initial) : emptyNewProfile);
  const [editing, setEditing] = useState(initial?.id);

  function handleSelect(profileId: string) {
    onChange((current) => selectProfile(current, profileId));
    apply();
  }

  function handleModel(profileId: string, picked: string) {
    onChange((current) => selectModel(current, profileId, picked));
    apply();
  }

  function openAddDialog() {
    setNewProfile(emptyNewProfile);
    setIsAddDialogOpen(true);
  }

  function openEditDialog(profile: ModelProfile) {
    setEditing(profile.id);
    setNewProfile(draftFromProfile(profile));
    setIsAddDialogOpen(true);
  }

  function closeAddDialog() {
    setEditing(undefined);
    setIsAddDialogOpen(false);
    setNewProfile(emptyNewProfile);
  }

  function handleAdd() {
    const draft: ProfileDraft = {
      name: newProfile.name.trim(),
      model: newProfile.model.trim(),
      models: newProfile.models,
      fallbackModel: newProfile.fallbackModel,
      failoverId: newProfile.failoverId,
      baseUrl: newProfile.baseUrl.trim(),
      apiKey: newProfile.apiKey
    };
    if (editing) {
      onChange(current => selectProfile(editProfile(current, draft, editing), editing));
    } else onChange((current) => addProfile(current, draft, `profile-${Date.now()}-${Math.random().toString(16).slice(2)}`));
    closeAddDialog();
    apply();
  }

  if (isAddDialogOpen) return (
    <div className="model-dialog-backdrop profile-editor-layer" role="presentation" onMouseDown={closeAddDialog}
      onKeyDown={event => { if (event.key === "Escape") closeAddDialog(); }}>
      <form
        aria-label={editing ? "编辑模型配置" : "新增模型配置"}
        className="add-profile-dialog profile-editor" aria-modal="true"
        role="dialog"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          handleAdd();
        }}
      >
        <header className="add-profile-header">
          <div>
            <strong>{editing ? "编辑模型配置" : "新增模型配置"}</strong>
            <small>{initial ? "请填写智谱 API Key，保存后重新发送消息。" : "桌面端使用系统钥匙串保存密钥"}</small>
          </div>
          <button type="button" aria-label="关闭配置编辑" onClick={closeAddDialog}>×</button>
        </header>

        <div className="add-profile-body">
          <label className="add-profile-field">
            <span>配置名称</span>
            <input
              aria-label={editing ? "编辑配置名称" : "新配置名称"}
              autoFocus={!initial}
              placeholder="例如 GLM"
              value={newProfile.name}
              onChange={(event) => setNewProfile((profile) => ({ ...profile, name: event.target.value }))}
            />
          </label>
          <label className="add-profile-field">
            <span>模型 ID</span>
            <input
              aria-label={editing ? "编辑模型 ID" : "新模型 ID"}
              placeholder="claude-* 或自定义模型名"
              value={newProfile.model}
              onChange={(event) => setNewProfile((profile) => ({ ...profile, model: event.target.value }))}
            />
          </label>
          <ProfileModelsField draft={newProfile} disabled={disabled} onChange={patch => setNewProfile(profile => ({ ...profile, ...patch }))} />
          <label className="add-profile-field">
            <span>API 地址</span>
            <input
              aria-label="新 API 地址"
              placeholder="https://api.anthropic.com"
              value={newProfile.baseUrl}
              onChange={(event) => setNewProfile((profile) => ({ ...profile, baseUrl: event.target.value }))}
            />
          </label>
          <label className="add-profile-field">
            <span>API Key</span>
            <input
              aria-label="新 API Key"
              type="password" autoFocus={!!initial}
              value={newProfile.apiKey}
              onChange={(event) => setNewProfile((profile) => ({ ...profile, apiKey: event.target.value }))}
            />
          </label>
          <ModelReliability draft={newProfile} profiles={settings.modelProfiles} disabled={disabled}
            editing={editing} select={failoverId => setNewProfile(current => ({ ...current, failoverId }))} />
        </div>

        <footer className="add-profile-actions">
          <button type="button" onClick={closeAddDialog}>取消</button>
          <button type="submit" className="save-profile" disabled={disabled || (/^https:\/\/open\.bigmodel\.cn(?:\/|$)/i.test(newProfile.baseUrl.trim()) && !newProfile.apiKey.trim())}>保存并启用</button>
        </footer>
      </form>
    </div>
  );

  const codexEffortLevels = ["", "low", "medium", "high", "xhigh"];
  const activeProfile = settings.modelProfiles.find(p => p.id === settings.activeModelProfileId) ?? settings.modelProfiles[0];
  const viewedProfile = settings.modelProfiles.find(p => p.id === viewedProfileId) ?? activeProfile;
  const viewedLabel = viewedProfile ? profileLabel(viewedProfile) : "默认配置";
  const viewedHasCustomKey = !!(viewedProfile?.apiKey.trim() || viewedProfile?.baseUrl.trim());
  const viewedMissingKey = !!viewedProfile && !!viewedProfile.baseUrl.trim() && !viewedProfile.apiKey.trim();
  const viewedBackup = viewedProfile ? settings.modelProfiles.find(p => p.id === viewedProfile.failoverId) : undefined;
  const hasMultipleProfiles = settings.modelProfiles.length > 1;
  const activeProfileHasCustomKey = !!(activeProfile?.apiKey.trim() || activeProfile?.baseUrl.trim());
  const otherProfiles = settings.modelProfiles.filter(p => p.id !== viewedProfile?.id);

  const needle = search.trim().toLowerCase();
  const crossProfileMatches = needle
    ? otherProfiles.flatMap(profile => {
        const label = profileLabel(profile);
        const host = profileHost(profile);
        const missingKey = !!profile.baseUrl.trim() && !profile.apiKey.trim();
        if (missingKey) return [];
        const headerHit = label.toLowerCase().includes(needle) || host.toLowerCase().includes(needle);
        const matched = headerHit
          ? profileModels(profile)
          : profileModels(profile).filter(id => id.toLowerCase().includes(needle));
        return matched.map(id => ({ profile, label, id }));
      })
    : [];
  const viewedMatchCount = viewedProfile
    ? profileModels(viewedProfile).filter(id => !needle || id.toLowerCase().includes(needle)).length
    : 0;

  const filteredCodexModels = needle ? models.filter(id => id.toLowerCase().includes(needle)) : models;
  const filteredAgyGroups = needle
    ? agyGroups.filter(group =>
        group.baseName.toLowerCase().includes(needle) ||
        group.baseId.toLowerCase().includes(needle) ||
        group.variants.some(v => v.id.toLowerCase().includes(needle) || v.name.toLowerCase().includes(needle)))
    : agyGroups;

  const popoverStyle = computePopoverStyle(anchorRect);

  return (
    <div className="model-dialog-backdrop msw-popover-backdrop" role="presentation" onMouseDown={onClose}
      onKeyDown={event => {
        if (event.key === "Escape") {
          if (providerMenuOpen) { event.stopPropagation(); setProviderMenuOpen(false); return; }
          onClose();
        }
      }}>
      <section
        role="dialog"
        aria-modal="true"
        aria-label="模型切换"
        className="model-switch-dialog msw"
        style={popoverStyle}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <aside className="msw-sidebar">
          <div className="msw-sidebar-heading">智能体</div>
          <AgentPicker
            value={page}
            onChange={setPage}
            standalone={props.standalone}
            team={props.team}
            disabled={disabled}
            variant="sidebar"
            sdkBadge={activeProfileHasCustomKey ? "API key" : "本机账号"}
          />
          <div className="msw-sidebar-footer">
            <button type="button" className="msw-sidebar-link" onClick={onManage}>管理模型配置</button>
          </div>
        </aside>

        <div className="msw-main">
          <header className="msw-account-header">
            {sdk && viewedProfile ? (
              <div className="msw-account-wrap">
                <div className="msw-account-card" data-missing-key={viewedMissingKey || undefined} data-open={providerMenuOpen || undefined}>
                  <button
                    type="button"
                    className="msw-account-main"
                    aria-expanded={hasMultipleProfiles ? providerMenuOpen : undefined}
                    aria-label={hasMultipleProfiles ? `切换接入配置，当前 ${viewedLabel}` : `启用 ${viewedLabel}`}
                    disabled={disabled}
                    onClick={() => {
                      if (hasMultipleProfiles) setProviderMenuOpen(open => !open);
                      else handleSelect(viewedProfile.id);
                    }}
                  >
                    <span className="msw-account-icon" aria-hidden="true"><KeyGlyph /></span>
                    <span className="msw-account-info">
                      <strong>{viewedHasCustomKey ? `API key · ${viewedLabel}` : viewedLabel}</strong>
                      <small>
                        <span title={viewedProfile.baseUrl.trim() || undefined}>
                          {viewedHasCustomKey ? `自有额度 · ${profileHost(viewedProfile)}` : "SDK 默认端点"}
                        </span>
                        {viewedBackup && <span>备用 · {viewedBackup.name || viewedBackup.model}</span>}
                      </small>
                    </span>
                    {hasMultipleProfiles && (
                      <span className={`msw-account-chevron ${providerMenuOpen ? "open" : ""}`} aria-hidden="true">
                        <ChevronDownIcon size={13} />
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    className={viewedMissingKey ? "msw-edit text" : "msw-edit msw-card-edit"}
                    disabled={disabled}
                    aria-label={viewedMissingKey ? `为 ${viewedLabel} 填写密钥` : `编辑 ${viewedLabel}`}
                    title={viewedMissingKey ? "填写密钥" : "编辑配置"}
                    onClick={() => openEditDialog(viewedProfile)}
                  >
                    {viewedMissingKey ? "填写密钥" : <EditGlyph />}
                  </button>
                </div>

                {providerMenuOpen && hasMultipleProfiles && (
                  <div className="msw-provider-menu" role="menu" aria-label="选择接入配置">
                    {settings.modelProfiles.map(profile => {
                      const label = profileLabel(profile);
                      const picked = viewedProfile.id === profile.id;
                      const isCurrent = profile.id === settings.activeModelProfileId && runtime === "sdk";
                      return (
                        <button
                          type="button"
                          key={profile.id}
                          role="menuitemradio"
                          aria-checked={picked}
                          className={picked ? "active" : ""}
                          onClick={() => { setViewedProfileId(profile.id); setProviderMenuOpen(false); }}
                        >
                          <span className="msw-provider-menu-info">
                            <strong>{label}{isCurrent ? " · 当前" : ""}</strong>
                            <small>{profileHost(profile)} · {profileModels(profile).length} 个模型</small>
                          </span>
                          {picked && <CheckIcon size={14} />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="msw-account-card msw-account-static">
                <span className="msw-account-icon" aria-hidden="true">
                  {isAgy ? <AgyAgentIcon /> : <CodexAgentIcon />}
                </span>
                <span className="msw-account-info">
                  <strong>{isAgy ? "本机账号 · Antigravity" : "本机账号 · Codex CLI"}</strong>
                  <small>{isAgy ? "使用 agy 自己的登录状态" : "使用 Codex CLI 登录凭证"}</small>
                </span>
              </div>
            )}
            <button type="button" className="msw-close" aria-label="关闭模型切换" onClick={onClose}>
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
            </button>
          </header>

          <div className="msw-search-wrap">
            <label className="msw-search">
              <SearchGlyph />
              <input
                type="search"
                aria-label="搜索模型"
                placeholder="搜索模型"
                spellCheck={false}
                autoComplete="off"
                value={search}
                onChange={event => setSearch(event.target.value)}
              />
            </label>
          </div>

          <div className="msw-body">
            {page !== runtime && <p className="msw-notice">确认切换后开始新上下文，之前的消息仍保留。</p>}
            {sdk && props.botModel && <p className="msw-note">当前 Bot 指定模型 <code>{props.botModel}</code>，优先于配置中的模型 ID。</p>}

            {sdk && viewedProfile ? (
              <div className="msw-sdk-pane">
                {viewedMissingKey ? (
                  <div className="msw-missing-box">
                    <small>{viewedLabel} 尚未填写 API Key</small>
                    <button type="button" onClick={() => openEditDialog(viewedProfile)}>填写密钥</button>
                  </div>
                ) : (
                  <ProfileModels
                    key={viewedProfile.id}
                    profile={viewedProfile}
                    label={viewedLabel}
                    disabled={disabled}
                    variant="list"
                    filter={search}
                    renderIcon={id => <ModelVendorIcon modelId={id} />}
                    onSelect={picked => handleModel(viewedProfile.id, picked)}
                    onAdd={picked => handleModel(viewedProfile.id, picked)}
                  />
                )}

                {crossProfileMatches.length > 0 && (
                  <div className="msw-cross-matches">
                    <div className="msw-section-label">其他接入匹配</div>
                    <div className="profile-models-rows">
                      {crossProfileMatches.map(({ profile, label, id }) => (
                        <span className="profile-model-row" key={`${profile.id}:${id}`}>
                          <button type="button" disabled={disabled} title={`${label} · ${id}`} onClick={() => handleModel(profile.id, id)}>
                            <span className="profile-model-glyph" aria-hidden="true"><ModelVendorIcon modelId={id} /></span>
                            <span className="profile-model-name">{id}</span>
                            <span className="msw-match-source" aria-hidden="true">{label}</span>
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {needle && viewedMatchCount === 0 && crossProfileMatches.length === 0 && (
                  <p className="msw-empty">没有匹配 “{search.trim()}” 的模型</p>
                )}
              </div>
            ) : isAgy ? (
              <div className="msw-codex">
                {agyLoading && agyModels.length === 0 && <p className="msw-notice" role="status">首次获取模型列表，约需十几秒。可以先用默认模型。</p>}
                {agyError && agyModels.length === 0 && <p className="msw-notice">获取模型列表失败：{agyError} <button type="button" onClick={refreshAgyModels}>重试</button></p>}
                {!agyLoading && !agyError && agyModels.length === 0 && <p className="msw-notice">Antigravity 没有返回可用模型。</p>}
                <div className="msw-list" role="list">
                  {(!needle || "沿用 agy 默认".includes(needle)) && (
                    <div role="listitem" className="msw-agy-row" data-current={!agyModel || undefined}>
                      <button type="button" className="msw-pick" aria-pressed={!agyModel} onClick={() => setAgyModel("")}>
                        <span className="msw-vendor" aria-hidden="true"><AgyAgentIcon /></span>
                        <span className="msw-text"><strong>沿用 agy 默认</strong></span>
                        {!agyModel && <span className="msw-check" aria-hidden="true"><CheckIcon size={14} /></span>}
                      </button>
                    </div>
                  )}
                  {filteredAgyGroups.map(group => {
                    const current = group.variants.some(variant => variant.id === agyModel);
                    const usual = group.variants.find(variant => variant.strength === "medium") ?? group.variants[0];
                    return (
                      <div role="listitem" className="msw-agy-row" data-current={current || undefined} key={group.baseId}>
                        <button type="button" className="msw-pick" aria-pressed={current} aria-label={group.baseName}
                          onClick={() => { if (!current) setAgyModel(usual.id); }}>
                          <span className="msw-vendor" aria-hidden="true"><ModelVendorIcon modelId={group.baseId || group.baseName} /></span>
                          <span className="msw-text"><strong title={group.baseName}>{group.baseName}</strong></span>
                          {current && group.variants.length <= 1 && <span className="msw-check" aria-hidden="true"><CheckIcon size={14} /></span>}
                        </button>
                        {group.variants.length > 1 && (
                          <div className="msw-strengths" role="group" aria-label={`${group.baseName} 推理强度`}>
                            {group.variants.map(variant => {
                              const label = AGY_STRENGTH_LABELS[variant.strength] ?? "默认";
                              return (
                                <button type="button" key={variant.id} aria-pressed={agyModel === variant.id}
                                  aria-label={`${group.baseName} ${label}`} title={variant.name} onClick={() => setAgyModel(variant.id)}>
                                  {label}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {needle && filteredAgyGroups.length === 0 && (
                    <p className="msw-empty">没有匹配 “{search.trim()}” 的 Antigravity 模型</p>
                  )}
                </div>
              </div>
            ) : (
              <div className="msw-codex">
                <div className="msw-list">
                  {(!needle || "沿用 cli 配置".includes(needle) || (props.codexDefault || "").toLowerCase().includes(needle)) && (
                    <button type="button" className="msw-pick standalone" aria-pressed={!model} onClick={() => setModel("")}>
                      <span className="msw-vendor" aria-hidden="true"><CodexAgentIcon /></span>
                      <span className="msw-text"><strong>沿用 CLI 配置</strong><small>{props.codexDefault || "自动选择"}</small></span>
                      {!model && <span className="msw-check" aria-hidden="true"><CheckIcon size={14} /></span>}
                    </button>
                  )}
                  {filteredCodexModels.map(id => (
                    <button type="button" key={id} className="msw-pick standalone" aria-pressed={model === id} onClick={() => setModel(id)}>
                      <span className="msw-vendor" aria-hidden="true"><ModelVendorIcon modelId={id} /></span>
                      <span className="msw-text"><code>{id}</code></span>
                      {model === id && <span className="msw-check" aria-hidden="true"><CheckIcon size={14} /></span>}
                    </button>
                  ))}
                  {needle && filteredCodexModels.length === 0 && (
                    <p className="msw-empty">没有匹配 “{search.trim()}” 的 Codex 模型</p>
                  )}
                </div>
                <label className="msw-field">
                  <span>手动指定模型 ID</span>
                  <input value={model} placeholder="留空则沿用 CLI 配置，或输入自定义模型 ID" spellCheck={false} onChange={e => setModel(e.target.value)} />
                </label>
              </div>
            )}
          </div>

          {!sdk && !isAgy && (
            <div className="msw-effort">
              <span id="msw-effort-label">推理强度</span>
              <div role="group" aria-labelledby="msw-effort-label">
                {codexEffortLevels.map((level, i) =>
                  <button type="button" key={level} disabled={disabled} aria-pressed={effort === level}
                    title={level || "使用模型默认值"}
                    onClick={() => setEffort(level)}>
                    {["默认", "低", "中", "高", "最高"][i]} <small>{level}</small>
                  </button>)}
              </div>
            </div>
          )}

          {isAgy ? (
            <footer className="msw-footer">
              <small>点击确认后切换到 Antigravity</small>
              <button type="button" className="primary" disabled={disabled} onClick={apply}>确认使用 Antigravity</button>
            </footer>
          ) : !sdk ? (
            <footer className="msw-footer">
              <small>点击确认后切换到 Codex CLI</small>
              <button type="button" className="primary" disabled={disabled} onClick={apply}>确认使用 Codex CLI</button>
            </footer>
          ) : (
            <footer className="msw-footer msw-footer-minimal">
              {otherProfiles.length > 0 ? (
                <div className="msw-quick-profiles" role="group" aria-label="快捷切换接入">
                  {otherProfiles.map(profile => {
                    const label = profileLabel(profile);
                    return (
                      <button
                        type="button"
                        key={profile.id}
                        className="msw-quick-profile"
                        aria-label={`启用 ${label}`}
                        title={`切换到 ${label} (${profile.model.trim() || "默认模型"})`}
                        disabled={disabled}
                        onClick={() => handleSelect(profile.id)}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <span className="msw-footer-spacer" />
              )}
              <button type="button" className="msw-add-ghost" disabled={disabled} onClick={openAddDialog}>
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
                新增模型配置
              </button>
            </footer>
          )}
        </div>
      </section>
    </div>
  );
}
