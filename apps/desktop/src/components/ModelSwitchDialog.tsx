import { ModelReliability } from "./ModelReliability";
import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AgentPicker, type Runtime } from "./AgentPicker";
import type { RunSettings, RunSettingsUpdater } from "../types/app";
import {
  profileLabel, draftFromProfile, editProfile,
  selectProfile,
  addProfile,
  type ProfileDraft
} from "./settings/shared";

type ModelSwitchDialogProps = {
  initialEditId?: string;
  runtime: Runtime;
  standalone: boolean;
  botModel?: string;
  codexModel?: string;
  codexDefault?: string;
  codexEffort?: string;
  onRuntimeChange: (value: Runtime) => void;
  onCodexChange: (model: string, effort: string) => void;
  settings: RunSettings;
  disabled?: boolean;
  onChange: (updater: RunSettingsUpdater) => void;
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

export function ModelSwitchDialog(props: ModelSwitchDialogProps) {
  const { settings, disabled = false, onChange, onClose, onManage, runtime } = props;
  const [page, setPage] = useState(runtime);
  const [model, setModel] = useState(props.codexModel || "");
  const [effort, setEffort] = useState(props.codexEffort || "");
  const [models, setModels] = useState<string[]>([]);
  useEffect(() => {
    if (page !== "codex") return;
    void invoke<string[]>("codex_model_list").then(list => setModels(list || [])).catch(() => setModels([]));
  }, [page]);
  const sdk = page === "sdk";
  function apply() {
    if (!sdk) props.onCodexChange(model.trim(), effort);
    props.onRuntimeChange(page);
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

  function openAddDialog() {
    setNewProfile(emptyNewProfile);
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
      fallbackModel: newProfile.fallbackModel,
      failoverId: newProfile.failoverId,
      baseUrl: newProfile.baseUrl.trim(),
      apiKey: newProfile.apiKey
    };
    if (editing) {
      onChange(current=>selectProfile(editProfile(current,draft,editing),editing));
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
            editing={editing} select={failoverId=>setNewProfile(current=>({...current,failoverId}))} />
        </div>

        <footer className="add-profile-actions">
          <button type="button" onClick={closeAddDialog}>取消</button>
          <button type="submit" className="save-profile" disabled={disabled || (/^https:\/\/open\.bigmodel\.cn(?:\/|$)/i.test(newProfile.baseUrl.trim()) && !newProfile.apiKey.trim())}>保存并启用</button>
        </footer>
      </form>
    </div>
  );

  const effortLevels = ["", "low", "medium", "high", sdk ? "max" : "xhigh"];
  const effortValue = sdk ? settings.effort : effort;

  return (
    <div className="model-dialog-backdrop" role="presentation" onMouseDown={onClose}
      onKeyDown={event => { if (event.key === "Escape") onClose(); }}>
      <section
        role="dialog"
        aria-modal="true"
        aria-label="模型切换"
        className="model-switch-dialog msw"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="msw-header">
          <div className="msw-title">
            <strong>切换模型</strong>
            <button type="button" className="msw-close" aria-label="关闭模型切换" onClick={onClose}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
            </button>
          </div>
          <AgentPicker value={page} onChange={setPage} standalone={props.standalone} disabled={disabled} />
        </header>

        <div className="msw-body">
          {page !== runtime && <p className="msw-notice">确认切换后开始新上下文，之前的消息仍保留。</p>}
          {sdk && props.botModel && <p className="msw-note">当前 Bot 指定模型 <code>{props.botModel}</code>，优先于配置中的模型 ID。</p>}

          {sdk ? (
            <div className="msw-list" role="list">
              {settings.modelProfiles.map((profile) => {
                const label = profileLabel(profile);
                const isActive = profile.id === settings.activeModelProfileId && runtime === "sdk";
                const backup=settings.modelProfiles.find(p=>p.id===profile.failoverId);
                const missingKey = !!profile.baseUrl.trim() && !profile.apiKey.trim();
                const host = (() => {
                  const url = profile.baseUrl.trim();
                  if (!url) return "SDK 默认端点";
                  try { return new URL(url).host || url; } catch { return url; }
                })();
                return (
                  <div role="listitem" className={`msw-row ${isActive ? "active" : ""}`} key={profile.id}>
                    <button type="button" className="msw-pick" aria-pressed={isActive} aria-label={`启用 ${label}`}
                      disabled={disabled} onClick={() => handleSelect(profile.id)}>
                      <span className="msw-radio" aria-hidden="true" />
                      <span className="msw-text">
                        <strong>{label}</strong>
                        <small><code>{profile.model.trim() || "SDK 默认模型"}</code><span title={profile.baseUrl.trim() || undefined}>{host}</span></small>
                        {backup && <small>备用 · {backup.name || backup.model}</small>}
                      </span>
                      {missingKey ? <span className="msw-tag warning">未填 Key</span> : null}
                    </button>
                    <button type="button" className={missingKey ? "msw-edit text" : "msw-edit"} disabled={disabled}
                      aria-label={missingKey ? `为 ${label} 填写密钥` : `编辑 ${label}`} title={missingKey ? "填写密钥" : "编辑配置"}
                      onClick={() => {
                        setEditing(profile.id);
                        setNewProfile(draftFromProfile(profile));
                        setIsAddDialogOpen(true);
                      }}>
                      {missingKey ? "填写密钥" : (
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden="true"><path d="m3 10 8-8 3 3-8 8-4 1zM9 4l3 3" /></svg>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="msw-codex">
              <label className="msw-field">
                <span>模型 ID</span>
                <input value={model} placeholder="留空则沿用 CLI 配置，或从下方选择" spellCheck={false} onChange={e => setModel(e.target.value)} />
              </label>
              <div className="msw-list">
                <button type="button" className="msw-pick standalone" aria-pressed={!model} onClick={() => setModel("")}>
                  <span className="msw-radio" aria-hidden="true" />
                  <span className="msw-text"><strong>沿用 CLI 配置</strong><small>{props.codexDefault || "自动选择"}</small></span>
                </button>
                {models.map(id => (
                  <button type="button" key={id} className="msw-pick standalone" aria-pressed={model === id} onClick={() => setModel(id)}>
                    <span className="msw-radio" aria-hidden="true" />
                    <span className="msw-text"><code>{id}</code></span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="msw-effort">
            <span id="msw-effort-label">推理强度</span>
            <div role="group" aria-labelledby="msw-effort-label">
              {effortLevels.map((level, i) =>
                <button type="button" key={level} disabled={disabled} aria-pressed={effortValue === level}
                  title={level || "使用模型默认值"}
                  onClick={() => sdk ? onChange(current => ({ ...current, effort: level })) : setEffort(level)}>
                  {["默认", "低", "中", "高", "最高"][i]} <small>{level}</small>
                </button>)}
            </div>
          </div>
        </div>

        {!sdk ? (
          <footer className="msw-footer">
            <small>使用 Codex CLI 登录凭证</small>
            <button type="button" className="primary" disabled={disabled} onClick={apply}>确认使用 Codex CLI</button>
          </footer>
        ) : (
          <footer className="msw-footer">
            <button type="button" className="link" onClick={onManage}>管理模型配置</button>
            <button type="button" disabled={disabled} onClick={openAddDialog}>
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
              新增模型配置
            </button>
          </footer>
        )}
      </section>
    </div>
  );
}
