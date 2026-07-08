import { useState } from "react";
import type { ModelProfile, RunSettings, RunSettingsUpdater } from "../types/app";

type ModelSwitchDialogProps = {
  settings: RunSettings;
  disabled?: boolean;
  onChange: (updater: RunSettingsUpdater) => void;
  onClose: () => void;
  onManage: () => void;
};

function profileLabel(profile: ModelProfile): string {
  return profile.name.trim() || profile.model.trim() || "未命名模型";
}

const emptyNewProfile = {
  name: "",
  model: "",
  baseUrl: "",
  apiKey: ""
};

export function ModelSwitchDialog({ settings, disabled = false, onChange, onClose, onManage }: ModelSwitchDialogProps) {
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [newProfile, setNewProfile] = useState(emptyNewProfile);

  function selectModelProfile(profileId: string) {
    onChange((current) => ({ ...current, activeModelProfileId: profileId }));
    onClose();
  }

  function openAddDialog() {
    setNewProfile(emptyNewProfile);
    setIsAddDialogOpen(true);
  }

  function closeAddDialog() {
    setIsAddDialogOpen(false);
    setNewProfile(emptyNewProfile);
  }

  function addModelProfile() {
    const profile: ModelProfile = {
      id: `profile-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      name: newProfile.name.trim(),
      model: newProfile.model.trim(),
      fallbackModel: "",
      baseUrl: newProfile.baseUrl.trim(),
      apiKey: newProfile.apiKey
    };

    onChange((current) => ({
      ...current,
      activeModelProfileId: profile.id,
      modelProfiles: [...current.modelProfiles, profile]
    }));
    closeAddDialog();
    onClose();
  }

  function duplicateProfile(profileId: string) {
    onChange((current) => {
      const sourceProfile = current.modelProfiles.find((profile) => profile.id === profileId);
      if (!sourceProfile) return current;
      const profile: ModelProfile = {
        ...sourceProfile,
        id: `profile-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        name: `${profileLabel(sourceProfile)} Copy`,
        apiKey: ""
      };

      return {
        ...current,
        activeModelProfileId: profile.id,
        modelProfiles: [...current.modelProfiles, profile]
      };
    });
  }

  function deleteProfile(profileId: string) {
    onChange((current) => {
      if (current.modelProfiles.length <= 1) return current;
      const remainingProfiles = current.modelProfiles.filter((profile) => profile.id !== profileId);

      return {
        ...current,
        activeModelProfileId: current.activeModelProfileId === profileId ? remainingProfiles[0].id : current.activeModelProfileId,
        modelProfiles: remainingProfiles
      };
    });
  }

  return (
    <div className="model-dialog-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        role="dialog"
        aria-modal="true"
        aria-label="模型切换"
        className="model-switch-dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="model-switch-header">
          <div>
            <strong>Model Switch</strong>
            <small>选择本次会话使用的模型配置</small>
          </div>
          <button type="button" aria-label="关闭模型切换" onClick={onClose}>×</button>
        </header>

        <div className="model-switch-list">
          {settings.modelProfiles.map((profile) => {
            const label = profileLabel(profile);
            const isActive = profile.id === settings.activeModelProfileId;

            return (
              <article className={`switch-profile-card ${isActive ? "active" : ""}`} key={profile.id}>
                <div className="switch-profile-main">
                  <span className="profile-avatar" aria-hidden="true">{label.slice(0, 1).toUpperCase()}</span>
                  <div>
                    <strong>{label}</strong>
                    <small>{profile.baseUrl.trim() || "使用 Claude SDK 默认端点"}</small>
                  </div>
                </div>
                <div className="switch-profile-tags">
                  {isActive ? <span>当前启用</span> : null}
                  <span>{profile.model.trim() || "SDK 默认模型"}</span>
                </div>
                <div className="switch-profile-actions">
                  <button type="button" disabled={disabled || isActive} onClick={() => selectModelProfile(profile.id)}>
                    启用 {label}
                  </button>
                  <button type="button" disabled={disabled} onClick={() => duplicateProfile(profile.id)}>
                    复制
                  </button>
                  <button
                    type="button"
                    disabled={disabled || settings.modelProfiles.length <= 1}
                    onClick={() => deleteProfile(profile.id)}
                  >
                    删除
                  </button>
                </div>
              </article>
            );
          })}
        </div>

        <footer className="model-switch-footer">
          <button type="button" onClick={onManage}>管理模型配置</button>
          <button type="button" className="add-profile" disabled={disabled} onClick={openAddDialog}>新增模型配置</button>
        </footer>

        {isAddDialogOpen ? (
          <div className="nested-dialog-backdrop" role="presentation" onMouseDown={closeAddDialog}>
            <form
              aria-label="新增模型配置"
              className="add-profile-dialog"
              role="dialog"
              onMouseDown={(event) => event.stopPropagation()}
              onSubmit={(event) => {
                event.preventDefault();
                addModelProfile();
              }}
            >
              <header className="add-profile-header">
                <div>
                  <strong>新增模型配置</strong>
                  <small>填入一个可快速切换的模型端点</small>
                </div>
                <button type="button" aria-label="关闭新增模型配置" onClick={closeAddDialog}>×</button>
              </header>

              <div className="add-profile-body">
                <label className="add-profile-field">
                  <span>配置名称</span>
                  <input
                    aria-label="新配置名称"
                    autoFocus
                    placeholder="SSSAiCode"
                    value={newProfile.name}
                    onChange={(event) => setNewProfile((profile) => ({ ...profile, name: event.target.value }))}
                  />
                </label>
                <label className="add-profile-field">
                  <span>模型 ID</span>
                  <input
                    aria-label="新模型 ID"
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
                    type="password"
                    value={newProfile.apiKey}
                    onChange={(event) => setNewProfile((profile) => ({ ...profile, apiKey: event.target.value }))}
                  />
                </label>
              </div>

              <footer className="add-profile-actions">
                <button type="button" onClick={closeAddDialog}>取消</button>
                <button type="submit" className="save-profile" disabled={disabled}>保存并启用</button>
              </footer>
            </form>
          </div>
        ) : null}
      </section>
    </div>
  );
}
