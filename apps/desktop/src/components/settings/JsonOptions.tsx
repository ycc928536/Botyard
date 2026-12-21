import { useState } from "react";
import type { RunSettings } from "../../types/app";

const fields = [
  ["sdkOptionsJson", "Raw SDK Options JSON", "其他 SDK 选项。此处只接受 JSON 对象。"],
  ["settingsJson", "Settings JSON", "传递给当前运行的设置。"],
  ["managedSettingsJson", "Managed Settings JSON", "受管理的设置和限制。"],
  ["outputFormat", "Output Format JSON", "指定返回内容的格式。"],
  ["toolConfig", "Tool Config JSON", "按工具配置行为。"],
  ["extraArgs", "Extra Args JSON", "额外的命令行参数。"],
  ["plugins", "Plugins JSON", "插件配置数组。也可以在插件页面编辑本地路径。"]
] as const;

export function JsonOptions({settings, onUpdate, disabled}: {
  settings: RunSettings;
  onUpdate: (key: keyof RunSettings, value: string) => void;
  disabled: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [key, label, help] = fields[index];
  const [drafts, setDrafts] = useState<Record<string,string>>({});
  const error = drafts[key] !== undefined;
  const value = drafts[key] ?? settings[key];
  function update(text: string) {
    if (text.trim()) {
      try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) !== (key === "plugins")) throw new Error();
      } catch {
        setDrafts(old => ({...old, [key]: text}));
        return;
      }
    }
    setDrafts(old => { const next = {...old}; delete next[key]; return next; });
    onUpdate(key, text);
  }
  return <div className="sdk-editor">
    <div className="sdk-field-pills" role="group" aria-label="快捷切换 SDK 参数">
      {fields.map(([id, name], i) => {
        const dirty = drafts[id] !== undefined;
        const filled = !!settings[id].trim();
        return (
          <button
            key={id}
            type="button"
            className={`sdk-field-pill ${i === index ? "active" : ""}`}
            onClick={() => setIndex(i)}
          >
            {name.replace(/ JSON$/, "")}
            {(dirty || filled) && <i className={dirty ? "dirty" : ""} aria-hidden="true" />}
          </button>
        );
      })}
    </div>
    <select aria-label="选择 SDK 参数" value={index} onChange={event => setIndex(Number(event.target.value))}>
      {fields.map(([id, name], i) => <option key={id} value={i}>{name}{drafts[id] !== undefined ? " · 未保存" : settings[id].trim() ? " · 已配置" : ""}</option>)}
    </select>
    <p className="settings-hint">{help}</p>
    <textarea key={key} className="code-textarea" spellCheck={false} aria-invalid={error} disabled={disabled}
      aria-label={label} value={value} rows={7} placeholder={key === "plugins" ? "[]" : "{}"}
      onChange={event => update(event.target.value)}/>
    <div className="sdk-editor-footer">
      {error ? <span role="alert">请输入有效的 JSON{key === "plugins" ? " 数组" : " 对象"}。当前草稿未保存，离开此页会丢弃。</span>
        : <span className={`settings-json-status ${value.trim() ? "ok" : "muted"}`}>{value.trim() ? "JSON 格式有效" : "使用默认值"}</span>}
      <div className="sdk-editor-actions">
        {value.trim() && (
          <button type="button" className="settings-mini-btn" disabled={disabled} onClick={() => update("")}>清空</button>
        )}
        <button type="button" className="settings-mini-btn" disabled={disabled || error || !value.trim()} onClick={() => update(JSON.stringify(JSON.parse(value), null, 2))}>格式化</button>
      </div>
    </div>
  </div>;
}
