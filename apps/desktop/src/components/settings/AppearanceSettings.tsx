import type { AppearanceSettings as AppearanceValue, RunSettings, RunSettingsUpdater } from "../../types/app";
import { defaultRunSettings } from "../../constants";
import "./appearanceSettings.css";

type ThemeOption = {
  id: AppearanceValue["theme"];
  label: string;
  tone: "light" | "dark" | "system";
};

const themeOptions: ThemeOption[] = [
  { id: "system", label: "跟随系统", tone: "system" },
  { id: "light", label: "浅色", tone: "light" },
  { id: "warm", label: "暖纸", tone: "light" },
  { id: "sage", label: "雾凇绿", tone: "light" },
  { id: "rose-light", label: "柔雾粉", tone: "light" },
  { id: "dark", label: "深色", tone: "dark" },
  { id: "graphite", label: "石墨", tone: "dark" },
  { id: "midnight", label: "午夜", tone: "dark" },
  { id: "nord", label: "北欧冰蓝", tone: "dark" },
  { id: "forest", label: "森夜", tone: "dark" },
  { id: "plum", label: "暮紫", tone: "dark" },
  { id: "contrast", label: "高对比", tone: "dark" }
];

const accentOptions = [
  { id: "indigo", label: "靛蓝", hex: "#4f46e5" },
  { id: "blue", label: "蓝色", hex: "#2563eb" },
  { id: "sky", label: "天蓝", hex: "#0284c7" },
  { id: "cyan", label: "青色", hex: "#0891b2" },
  { id: "mint", label: "薄荷", hex: "#0d9488" },
  { id: "green", label: "绿色", hex: "#059669" },
  { id: "amber", label: "琥珀", hex: "#d97706" },
  { id: "orange", label: "橙色", hex: "#ea580c" },
  { id: "rose", label: "玫瑰", hex: "#e11d48" },
  { id: "pink", label: "粉色", hex: "#db2777" },
  { id: "purple", label: "紫色", hex: "#7c3aed" },
  { id: "slate", label: "铅灰", hex: "#475569" }
] as const;

type CuratedPreset = {
  id: string;
  name: string;
  note: string;
  theme: AppearanceValue["theme"];
  accentColor: string;
  bg: string;
  panel: string;
  accent: string;
};

const curatedPresets: CuratedPreset[] = [
  { id: "geek-dark", name: "极客深空", note: "深色 · 青色", theme: "dark", accentColor: "cyan", bg: "#101114", panel: "#1d2026", accent: "#67e8f9" },
  { id: "frost-indigo", name: "霜白靛蓝", note: "浅色 · 靛蓝", theme: "light", accentColor: "indigo", bg: "#f5f6f8", panel: "#ffffff", accent: "#4f46e5" },
  { id: "warm-ink", name: "暖纸青墨", note: "暖纸 · 薄荷", theme: "warm", accentColor: "mint", bg: "#f7f2ea", panel: "#fffaf3", accent: "#0d9488" },
  { id: "midnight-amber", name: "午夜琥珀", note: "午夜 · 琥珀", theme: "midnight", accentColor: "amber", bg: "#08111f", panel: "#132238", accent: "#fbbf24" },
  { id: "nord-sky", name: "北欧冰川", note: "北欧 · 天蓝", theme: "nord", accentColor: "sky", bg: "#1c222d", panel: "#273040", accent: "#38bdf8" },
  { id: "forest-emerald", name: "森夜松影", note: "森夜 · 绿色", theme: "forest", accentColor: "green", bg: "#0c1714", panel: "#162923", accent: "#34d399" },
  { id: "plum-nebula", name: "暮紫星云", note: "暮紫 · 紫色", theme: "plum", accentColor: "purple", bg: "#151020", panel: "#231a35", accent: "#c4b5fd" },
  { id: "sage-tea", name: "雾凇清茶", note: "雾凇 · 绿色", theme: "sage", accentColor: "green", bg: "#eef3ef", panel: "#fbfdfb", accent: "#059669" }
];

const fontSizeOptions: { id: AppearanceValue["fontSize"]; label: string; hint: string }[] = [
  { id: "small", label: "小", hint: "紧凑阅读" },
  { id: "normal", label: "标准", hint: "推荐默认" },
  { id: "large", label: "大", hint: "舒适护眼" }
];

export function AppearanceSettings({ settings, onChange }: { settings: RunSettings; onChange: (updater: RunSettingsUpdater) => void }) {
  const { appearance } = settings;
  const patchAppearance = (delta: Partial<AppearanceValue>) =>
    onChange((current) => ({ ...current, appearance: { ...current.appearance, ...delta } }));

  const activeThemeLabel = themeOptions.find((t) => t.id === appearance.theme)?.label ?? appearance.theme;
  const activeAccentLabel = accentOptions.find((c) => c.id === appearance.accentColor)?.label ?? appearance.accentColor;

  return (
    <div className="settings-stack appearance-page">
      {/* 实时效果预览 */}
      <section className="settings-card appearance-preview-card" aria-label="外观实时预览">
        <div className="appearance-card-head">
          <div>
            <h3>实时预览</h3>
            <p>{activeThemeLabel} · {activeAccentLabel} · {appearance.fontSize === "small" ? "小字号" : appearance.fontSize === "large" ? "大字号" : "标准字号"}{appearance.compactMode ? " · 紧凑" : ""}</p>
          </div>
          <button
            type="button"
            className="reset-appearance-btn"
            onClick={() => onChange((current) => ({ ...current, appearance: defaultRunSettings.appearance }))}
          >
            重置外观到默认
          </button>
        </div>
        <div className="appearance-preview-frame" aria-hidden="true">
          <div className="preview-sidebar">
            <span className="preview-dot-row"><i /><i /><i /></span>
            <span className="preview-nav-item active" />
            <span className="preview-nav-item" />
            <span className="preview-nav-item short" />
          </div>
          <div className="preview-canvas">
            <div className="preview-bubble user">帮我检查一下主题配色与对比度</div>
            <div className="preview-bubble assistant">
              <span className="preview-tag">已完成</span>
              已同步 <code>theme</code> 与强调色变量，亮暗切换自然清晰。
            </div>
            <div className="preview-composer">
              <span>继续输入任务…</span>
              <span className="preview-send">↑</span>
            </div>
          </div>
        </div>
      </section>

      {/* 精选配色搭配 */}
      <section className="settings-card">
        <div className="appearance-card-head">
          <div>
            <h3>精选搭配</h3>
            <p>一键应用协调的主题背景与强调色组合</p>
          </div>
        </div>
        <div className="appearance-presets" role="group" aria-label="精选搭配">
          {curatedPresets.map((preset) => {
            const active = appearance.theme === preset.theme && appearance.accentColor === preset.accentColor;
            return (
              <button
                key={preset.id}
                type="button"
                className={`appearance-preset-card ${active ? "active" : ""}`}
                aria-pressed={active}
                onClick={() => patchAppearance({ theme: preset.theme, accentColor: preset.accentColor })}
              >
                <span className="preset-swatches" aria-hidden="true">
                  <i style={{ background: preset.bg }} />
                  <i style={{ background: preset.panel }} />
                  <i style={{ background: preset.accent }} />
                </span>
                <span className="preset-meta">
                  <strong>{preset.name}</strong>
                  <small>{preset.note}</small>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 主题模式 */}
      <section className="settings-card">
        <div className="appearance-card-head">
          <div>
            <h3>主题模式</h3>
            <p>支持浅色、深色、护眼与高对比 12 套界面主题</p>
          </div>
        </div>
        <div className="theme-options appearance-theme-grid" role="group" aria-label="主题模式">
          {themeOptions.map(({ id, label }) => (
            <button
              className={appearance.theme === id ? "active" : ""}
              key={id}
              type="button"
              aria-label={label}
              aria-pressed={appearance.theme === id}
              onClick={() => patchAppearance({ theme: id })}
            >
              <span className={`theme-mini-window theme-swatch ${id}`} aria-hidden="true">
                <i className="mini-side" />
                <i className="mini-main"><b /></i>
              </span>
              <span className="theme-label">{label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* 强调色 */}
      <section className="settings-card">
        <div className="appearance-card-head">
          <div>
            <h3>强调色</h3>
            <p>应用于主按钮、选中状态、焦点边框与高亮标记</p>
          </div>
        </div>
        <div className="color-options appearance-color-grid" role="group" aria-label="强调色">
          {accentOptions.map(({ id, label, hex }) => (
            <button
              aria-label={label}
              aria-pressed={appearance.accentColor === id}
              className={`${appearance.accentColor === id ? "active" : ""} ${id}`}
              key={id}
              type="button"
              onClick={() => patchAppearance({ accentColor: id })}
            >
              <span style={{ background: hex }} aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* 排版与密度 */}
      <section className="settings-card appearance-density-card">
        <div className="appearance-card-head">
          <div>
            <h3>排版与界面密度</h3>
            <p>根据屏幕尺寸与阅读习惯调整字号与留白</p>
          </div>
        </div>
        <div className="appearance-density-grid">
          <div className="appearance-fontsize-block">
            <span className="appearance-field-title">字体大小</span>
            <div className="appearance-fontsize-group" role="group" aria-label="字体大小">
              {fontSizeOptions.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={appearance.fontSize === item.id ? "active" : ""}
                  aria-pressed={appearance.fontSize === item.id}
                  onClick={() => patchAppearance({ fontSize: item.id })}
                >
                  <strong>{item.label}</strong>
                  <small>{item.hint}</small>
                </button>
              ))}
            </div>
          </div>

          <label className="toggle-row appearance-compact-toggle">
            <input
              aria-label="紧凑模式"
              checked={appearance.compactMode}
              type="checkbox"
              onChange={(event) => patchAppearance({ compactMode: event.target.checked })}
            />
            <span>
              <strong>紧凑模式</strong>
              <small>减少列表、卡片与消息间距，同屏显示更多内容</small>
            </span>
          </label>
        </div>
      </section>
    </div>
  );
}
