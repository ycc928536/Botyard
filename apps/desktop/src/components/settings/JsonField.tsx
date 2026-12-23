import { useState } from "react";

export type JsonKind = "object" | "array" | "any";

export function isValidJson(text: string, kind: JsonKind): boolean {
  if (!text.trim()) return true;
  try {
    const parsed: unknown = JSON.parse(text);
    if (kind === "any") return true;
    return Boolean(parsed) && typeof parsed === "object" && Array.isArray(parsed) === (kind === "array");
  } catch {
    return false;
  }
}

/** A JSON setting that only commits valid text; an invalid draft stays here and is never saved. */
export function JsonField({
  label, ariaLabel = label, value, kind, disabled, onCommit, placeholder, rows = 3, templates
}: {
  label: string;
  ariaLabel?: string;
  value: string;
  kind: JsonKind;
  disabled: boolean;
  onCommit(text: string): void;
  placeholder?: string;
  rows?: number;
  templates?: { label: string; value: string }[];
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? value;
  const valid = isValidJson(text, kind);
  const filled = Boolean(text.trim());

  function update(next: string) {
    if (!isValidJson(next, kind)) {
      setDraft(next);
      return;
    }
    setDraft(null);
    onCommit(next);
  }

  return (
    <div className="settings-field wide">
      <div className="settings-field-bar">
        <span>{label}</span>
        <div className="settings-field-tools">
          {filled && <span className={`settings-json-status ${valid ? "ok" : "err"}`}>{valid ? "JSON 有效" : "格式有误"}</span>}
          <button type="button" className="settings-inline-link" disabled={disabled || !valid || !filled}
            onClick={() => update(JSON.stringify(JSON.parse(text), null, 2))}>格式化</button>
          {filled && <button type="button" className="settings-inline-link" disabled={disabled} onClick={() => update("")}>清空</button>}
        </div>
      </div>
      <textarea className="code-textarea" aria-label={ariaLabel} aria-invalid={!valid} spellCheck={false}
        disabled={disabled} rows={rows} placeholder={placeholder} value={text} onChange={(e) => update(e.target.value)} />
      {!valid && <span role="alert" className="settings-json-status err">JSON 无效，未保存</span>}
      {templates && (
        <div className="settings-chip-bar">
          <span className="settings-chip-bar-label">快捷模板</span>
          {templates.map((tpl) => (
            <button key={tpl.label} type="button" className="settings-chip" disabled={disabled} onClick={() => update(tpl.value)}>{tpl.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}
