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
import { appearanceThemes, colorModes } from "../../appearanceThemes";
import "./appearanceSettings.css";

const themes = Object.keys(appearanceThemes) as AppearanceTheme[];
const previewCount = 4;
const colorModeOptions = Object.keys(colorModes) as AppearanceColorMode[];

// Keep both the selected theme and the search result visible in the collapsed gallery.
function featuredThemes(selected: AppearanceTheme, searchField?: string) {
  const pinned = themes.filter(id => id === selected || appearanceThemes[id] === searchField);
  const rest = themes.filter(id => !pinned.includes(id)).slice(0, previewCount - pinned.length);
  return themes.filter(id => pinned.includes(id) || rest.includes(id));
}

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

function ThemePreview({ theme, compact }: { theme: AppearanceTheme; compact: boolean }) {
  if (compact) return <span className="theme-preview theme-palette" data-theme={theme} aria-hidden="true" />;
  return (
    <span className="theme-preview" data-theme={theme} aria-hidden="true">
      <span className="theme-preview-nav">
        <i /><i /><i />
      </span>
      <span className="theme-preview-chat">
        <i className="theme-preview-question" />
        <i className="theme-preview-response" />
        <i className="theme-preview-composer" />
      </span>
    </span>
  );
}

type AppearanceProps = {
  settings: RunSettings;
  onChange: (updater: RunSettingsUpdater) => void;
  searchField?: string;
};

export function AppearanceSettings({ settings, onChange, searchField }: AppearanceProps) {
  const { appearance } = settings;
  const [expanded, setExpanded] = useState(false);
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

  const visibleThemes = expanded ? themes : featuredThemes(appearance.theme, searchField);

  return (
    <div className="settings-stack appearance-page">
      <section className="settings-card appearance-sheet">
        <div className="appearance-row appearance-inline-row appearance-mode-row">
          <h3>显示模式</h3>
          <div className="appearance-modes" role="radiogroup" aria-label="显示模式">
            {colorModeOptions.map(id => (
              <label key={id}>
                <input
                  type="radio"
                  aria-label={colorModes[id]}
                  name="appearance-color-mode"
                  value={id}
                  checked={appearance.colorMode === id}
                  onChange={() => patchAppearance({ colorMode: id })}
                />
                <span><ColorModeIcon mode={id} />{colorModes[id]}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="appearance-row">
          <div className="appearance-row-head">
            <h3>配色主题</h3>
            <button
              type="button"
              className="theme-expand"
              aria-expanded={expanded}
              aria-controls="appearance-themes"
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? "收起主题" : "更多主题"}
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m4 6 4 4 4-4" />
              </svg>
            </button>
          </div>
          <div className="theme-options" id="appearance-themes" role="group" aria-label="配色主题">
            {visibleThemes.map((id, index) => (
              <button
                key={id}
                type="button"
                className={index < previewCount ? "theme-card" : "theme-card compact"}
                aria-label={appearanceThemes[id]}
                aria-pressed={appearance.theme === id}
                onClick={() => patchAppearance({ theme: id, accentColor: "auto" })}
              >
                <ThemePreview theme={id} compact={index >= previewCount} />
                <span className="theme-card-label">
                  {appearanceThemes[id]}
                  {appearance.theme === id && (
                    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="m3 8 3 3 7-7" />
                    </svg>
                  )}
                </span>
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="settings-card appearance-sheet">
        {/* 字体 */}
        <div className="appearance-row appearance-inline-row">
          <div className="appearance-row-copy">
            <h3>界面字体</h3>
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

        <div className="appearance-row appearance-material">
          <div className="material-controls">
            <label>界面圆角
              <input type="range" min="0" max="20" aria-label="界面圆角" value={appearance.cornerRadius??10}
                onChange={e=>patchAppearance({cornerRadius:Number(e.target.value)})}/>
              <output>{appearance.cornerRadius??10} px</output>
            </label>
            <label>界面透明度
              <input type="range" min="0" max="85" aria-label="界面透明度" value={appearance.glass??0}
                onChange={e=>patchAppearance({glass:Number(e.target.value)})}/>
              <output>{appearance.glass??0}%</output>
            </label>
            <small>同时调整侧栏和主对话区的毛玻璃透明度。</small>
          </div>
          <div aria-hidden="true" className="material-preview">
            <div><b>Botyard</b><i/><i/><i/></div>
            <div><i/><i/><i/></div>
          </div>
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
            <p>降低标题、按钮和列表的字重。</p>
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
            <p>缩小列表和消息间距。</p>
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
            <p>还原配色、显示模式和排版。</p>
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
