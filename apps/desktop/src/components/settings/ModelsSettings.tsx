import type { ModelProfile, RunSettings } from "../../types/app";
import { PlusIcon } from "../Icons";
import { profileLabel } from "./shared";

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
  const count = settings.modelProfiles.length;

  return (
    <div className="settings-group model-profile-section">
      <div className="settings-group-heading model-profile-heading">
        <div>
          <div className="settings-group-title">模型配置 <span>{count}</span></div>
          <small>点击卡片切换当前使用的模型。编辑配置可测试连接、设置自动切换。</small>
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
                if (isActive || disabled || (event.target as HTMLElement).closest("button")) return;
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
                  <code title={profile.model.trim() || "SDK 默认模型"}>{profile.model.trim() || "SDK 默认模型"}</code>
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
            </article>
          );
        })}
      </div>
    </div>
  );
}
