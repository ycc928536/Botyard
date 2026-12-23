import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type {
  AppearanceColorMode,
  AppearanceFontFamily,
  AppearanceSettings as AppearanceValue,
  AppearanceTheme,
  RunSettings,
  RunSettingsUpdater
} from "../../types/app";
import { defaultRunSettings } from "../../constants";
import "./appearanceSettings.css";

type ThemePreset = {
  id: AppearanceTheme;
  label: string;
};

const themePresets: ThemePreset[] = [
  { id: "forest", label: "森林" },
  { id: "mint", label: "薄荷" },
  { id: "honey", label: "蜜蜂" },
  { id: "parchment", label: "羊皮纸" },
  { id: "gray", label: "石墨灰" },
  { id: "ocean", label: "海蓝" },
  { id: "lavender", label: "紫藤" },
  { id: "sakura", label: "樱粉" },
  { id: "bean", label: "护眼·豆绿" },
  { id: "cream", label: "护眼·米黄" }
];

const colorModeOptions: { id: AppearanceColorMode; label: string }[] = [
  { id: "light", label: "浅色" },
  { id: "dark", label: "深色" },
  { id: "system", label: "跟随系统" }
];

const fontStyleOptions: { id: AppearanceFontFamily; label: string }[] = [
  { id: "sans", label: "无衬线（默认）" },
  { id: "serif", label: "衬线" },
  { id: "mono", label: "等宽" }
];

const curatedFontOptions: { id: AppearanceFontFamily; label: string }[] = [
  { id: "PingFang SC", label: "苹方 (PingFang SC)" },
  { id: "Hiragino Sans GB", label: "冬青黑体 (Hiragino Sans GB)" },
  { id: "Songti SC", label: "华文宋体 (Songti SC)" },
  { id: "Kaiti SC", label: "华文楷体 (Kaiti SC)" },
  { id: "Yuanti SC", label: "华文圆体 (Yuanti SC)" },
  { id: "SF Pro Text", label: "SF Pro" },
  { id: "Inter", label: "Inter" },
  { id: "JetBrains Mono", label: "JetBrains Mono" },
  { id: "Menlo", label: "Menlo" },
  { id: "Georgia", label: "Georgia" }
];

const fontSizeOptions: { id: AppearanceValue["fontSize"]; label: string }[] = [
  { id: "xsmall", label: "更小" },
  { id: "small", label: "小" },
  { id: "normal", label: "中" },
  { id: "large", label: "大" }
];

function ColorModeIcon({ mode }: { mode: AppearanceColorMode }) {
  if (mode === "dark") {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M13.2 9.6A5.5 5.5 0 0 1 6.4 2.8a5.6 5.6 0 1 0 6.8 6.8Z" />
      </svg>
    );
  }
  if (mode === "system") {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="2" y="2.5" width="12" height="8.5" rx="1.6" />
        <path d="M5.5 13.5h5M8 11v2.5" />
      </svg>
    );
  }
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8" cy="8" r="2.7" />
      <path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M12.4 3.6l-1 1M4.6 11.4l-1 1" />
    </svg>
  );
}

export function AppearanceSettings({ settings, onChange }: { settings: RunSettings; onChange: (updater: RunSettingsUpdater) => void }) {
  const { appearance } = settings;
  const [systemFonts, setSystemFonts] = useState<string[]>([]);
  const patchAppearance = (delta: Partial<AppearanceValue>) =>
    onChange((current) => ({ ...current, appearance: { ...current.appearance, ...delta } }));

  useEffect(() => {
    let active = true;
    void invoke<string[]>("list_system_fonts")
      .then((fonts) => {
        if (active && Array.isArray(fonts)) setSystemFonts(fonts);
      })
      .catch(() => {
        // Ignore outside Tauri
      });
    return () => { active = false; };
  }, []);

  const curatedIds = new Set([...fontStyleOptions, ...curatedFontOptions].map((item) => item.id.toLowerCase()));
  const extraSystemFonts = systemFonts.filter((name) => !curatedIds.has(name.toLowerCase()));

  const previewTone = appearance.colorMode === "dark" ? "dark" : "light";

  return (
    <div className="settings-stack appearance-page">
      <div className="appearance-section-label">界面样式</div>

      <section className="settings-card appearance-sheet">
        {/* 主题模式 */}
        <div className="appearance-row appearance-theme-block">
          <div className="appearance-row-head">
            <div className="appearance-row-copy">
              <h3>主题模式</h3>
              <p>选择界面主题和亮暗模式。</p>
            </div>

            <div className="appearance-mode-select-wrap">
              <span className="appearance-mode-icon"><ColorModeIcon mode={appearance.colorMode} /></span>
              <select
                aria-label="亮暗模式"
                className="appearance-select appearance-mode-select"
                value={appearance.colorMode}
                onChange={(event) => patchAppearance({ colorMode: event.target.value as AppearanceColorMode })}
              >
                {colorModeOptions.map((item) => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="theme-options appearance-theme-cards" role="group" aria-label="主题模式" data-preview-tone={previewTone}>
            {themePresets.map(({ id, label }) => {
              const active = appearance.theme === id;
              return (
                <button
                  key={id}
                  type="button"
                  className={`theme-card-btn ${active ? "active" : ""}`}
                  aria-label={label}
                  aria-pressed={active}
                  onClick={() => patchAppearance({ theme: id, accentColor: "auto" })}
                >
                  <span className={`theme-card-preview theme-preview-${id} ${active ? "active" : ""}`} aria-hidden="true">
                    <span className="theme-preview-top">
                      <span className="theme-preview-bars">
                        <i className="bar-accent" />
                        <i className="bar-subtle" />
                      </span>
                      <span className={`theme-preview-radio ${active ? "checked" : ""}`} />
                    </span>
                    <span className="theme-preview-sheet">
                      <i className="line-primary" />
                      <i className="line-secondary" />
                    </span>
                  </span>
                  <span className="theme-card-label">{label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 字体 */}
        <div className="appearance-row appearance-inline-row">
          <div className="appearance-row-copy">
            <h3>字体</h3>
            <p>支持通用风格、精选字体与本机已安装的所有系统字体。</p>
          </div>
          <select
            aria-label="字体"
            className="appearance-select appearance-font-select"
            value={appearance.fontFamily}
            onChange={(event) => patchAppearance({ fontFamily: event.target.value })}
          >
            <optgroup label="通用风格">
              {fontStyleOptions.map((item) => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </optgroup>
            <optgroup label="精选字体">
              {curatedFontOptions.map((item) => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </optgroup>
            {extraSystemFonts.length > 0 && (
              <optgroup label={`本机字体 (${extraSystemFonts.length})`}>
                {extraSystemFonts.map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </optgroup>
            )}
          </select>
        </div>

        {/* 文字大小 */}
        <div className="appearance-row appearance-inline-row">
          <div className="appearance-row-copy">
            <h3>文字大小</h3>
            <p>缩放整个界面的文字和控件。</p>
          </div>
          <select
            aria-label="文字大小"
            className="appearance-select"
            value={appearance.fontSize}
            onChange={(event) => patchAppearance({ fontSize: event.target.value as AppearanceValue["fontSize"] })}
          >
            {fontSizeOptions.map((item) => (
              <option key={item.id} value={item.id}>{item.label}</option>
            ))}
          </select>
        </div>

        {/* 文字调细 */}
        <div className="appearance-row appearance-inline-row">
          <div className="appearance-row-copy">
            <h3>文字调细</h3>
            <p>减轻标题、按钮和列表里的粗字。</p>
          </div>
          <label className="appearance-switch">
            <input
              aria-label="文字调细"
              checked={appearance.thinText ?? false}
              type="checkbox"
              onChange={(event) => patchAppearance({ thinText: event.target.checked })}
            />
            <span className="appearance-switch-track" aria-hidden="true" />
          </label>
        </div>

        {/* 紧凑模式 */}
        <div className="appearance-row appearance-inline-row">
          <div className="appearance-row-copy">
            <h3>紧凑模式</h3>
            <p>减少列表、卡片与消息间距，同屏显示更多内容。</p>
          </div>
          <label className="appearance-switch">
            <input
              aria-label="紧凑模式"
              checked={appearance.compactMode}
              type="checkbox"
              onChange={(event) => patchAppearance({ compactMode: event.target.checked })}
            />
            <span className="appearance-switch-track" aria-hidden="true" />
          </label>
        </div>

        {/* 重置默认 */}
        <div className="appearance-row appearance-inline-row">
          <div className="appearance-row-copy">
            <h3>恢复默认外观</h3>
            <p>将主题、亮暗模式与排版设置还原为默认配置。</p>
          </div>
          <button
            type="button"
            className="reset-appearance-btn"
            onClick={() => onChange((current) => ({ ...current, appearance: defaultRunSettings.appearance }))}
          >
            重置默认
          </button>
        </div>
      </section>
    </div>
  );
}
