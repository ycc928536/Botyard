import type { ModelProfile, RunSettings } from "../../types/app";
import { profileLabel } from "./shared";

export function ModelsSettings({
  disabled,
  settings,
  onAdd,
  onDelete,
  onDuplicate,
  onEdit,
  onSelect
}: {
  disabled: boolean;
  settings: RunSettings;
  onAdd: () => void;
  onDelete: (profileId: string) => void;
  onDuplicate: (profileId: string) => void;
  onEdit: (profile: ModelProfile) => void;
  onSelect: (profileId: string) => void;
}) {
  return (
    <div className="settings-group model-profile-section">
      <div className="settings-group-heading">
        <div className="settings-group-title">Model Profiles</div>
        <button type="button" disabled={disabled} onClick={onAdd}>新增模型配置</button>
      </div>

      <div className="profile-card-list">
        {settings.modelProfiles.map((profile) => {
          const label = profileLabel(profile);
          const isActive = profile.id === settings.activeModelProfileId;

          return (
            <article className={`profile-card ${isActive ? "active" : ""}`} key={profile.id}>
              <div className="profile-card-main">
                <span className="profile-avatar" aria-hidden="true">{label.slice(0, 1).toUpperCase()}</span>
                <div>
                  <strong>{label}</strong>
                  <small>{profile.baseUrl.trim() || "使用 Claude SDK 默认端点"}</small>
                </div>
              </div>
              <div className="profile-card-meta">
                {isActive ? <span className="profile-badge">当前启用</span> : null}
                <span className="profile-badge muted">{profile.model.trim() || "SDK 默认模型"}</span>
                {!profile.apiKey.trim() ? <span className="profile-badge muted">Key 未持久化</span> : null}
              </div>
              <div className="profile-card-actions">
                <button type="button" disabled={disabled || isActive} onClick={() => onSelect(profile.id)}>
                  启用 {label}
                </button>
                <button type="button" disabled={disabled} onClick={() => onEdit(profile)}>
                  编辑 {label}
                </button>
                <button type="button" disabled={disabled} onClick={() => onDuplicate(profile.id)}>
                  复制 {label}
                </button>
                <button type="button" disabled={disabled || settings.modelProfiles.length <= 1} onClick={() => onDelete(profile.id)}>
                  删除 {label}
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
