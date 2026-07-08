import type { RunSettings, RunSettingsUpdater } from "../../types/app";

export function AppearanceSettings({ settings, onChange }: { settings: RunSettings; onChange: (updater: RunSettingsUpdater) => void }) {
  return (
    <div className="settings-stack">
      <section className="settings-card">
        <h3>主题模式</h3>
        <div className="theme-options" role="group" aria-label="主题模式">
          {[
            ["system", "跟随系统"],
            ["light", "浅色"],
            ["dark", "深色"],
            ["graphite", "石墨"],
            ["midnight", "午夜"],
            ["warm", "暖纸"],
            ["contrast", "高对比"]
          ].map(([theme, label]) => (
            <button
              className={settings.appearance.theme === theme ? "active" : ""}
              key={theme}
              type="button"
              onClick={() => onChange((current) => ({ ...current, appearance: { ...current.appearance, theme: theme as RunSettings["appearance"]["theme"] } }))}
            >
              <span className={`theme-swatch ${theme}`} aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      </section>

      <section className="settings-card">
        <h3>强调色</h3>
        <div className="color-options" role="group" aria-label="强调色">
          {[
            ["indigo", "靛蓝"],
            ["blue", "蓝色"],
            ["cyan", "青色"],
            ["green", "绿色"],
            ["mint", "薄荷"],
            ["amber", "琥珀"],
            ["orange", "橙色"],
            ["rose", "玫瑰"],
            ["pink", "粉色"],
            ["purple", "紫色"]
          ].map(([color, label]) => (
            <button
              aria-label={label}
              className={`${settings.appearance.accentColor === color ? "active" : ""} ${color}`}
              key={color}
              type="button"
              onClick={() => onChange((current) => ({ ...current, appearance: { ...current.appearance, accentColor: color } }))}
            >
              <span aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      </section>

      <section className="settings-card two-column">
        <label className="settings-field">
          <span>字体大小</span>
          <select
            aria-label="字体大小"
            value={settings.appearance.fontSize}
            onChange={(event) => onChange((current) => ({
              ...current,
              appearance: { ...current.appearance, fontSize: event.target.value as RunSettings["appearance"]["fontSize"] }
            }))}
          >
            <option value="small">小</option>
            <option value="normal">标准</option>
            <option value="large">大</option>
          </select>
        </label>
        <label className="toggle-row">
          <input
            aria-label="紧凑模式"
            checked={settings.appearance.compactMode}
            type="checkbox"
            onChange={(event) => onChange((current) => ({
              ...current,
              appearance: { ...current.appearance, compactMode: event.target.checked }
            }))}
          />
          <span>
            <strong>紧凑模式</strong>
            <small>减少列表与卡片间距</small>
          </span>
        </label>
      </section>
    </div>
  );
}
