import { useEffect, useRef, useState } from "react";
import { ChevronDownIcon } from "./Icons";

type ModelComboboxProps = {
  label: string;
  ariaLabel: string;
  placeholder?: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  /** Optional action shown on the label row, e.g. fetching the list. */
  action?: { label: string; busy?: boolean; disabled?: boolean; onClick: () => void };
  hint?: string;
  /** Open the list above the field (for fields at the bottom of a dialog). */
  dropUp?: boolean;
};

/** Text input with a dropdown of known models; typing stays free-form. */
export function ModelCombobox({ label, ariaLabel, placeholder, value, options, onChange, action, hint, dropUp }: ModelComboboxProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  const query = value.trim().toLowerCase();
  const exact = options.includes(value);
  const visible = !query || exact ? options : options.filter(option => option.toLowerCase().includes(query));

  return (
    <div className="add-profile-field model-combo" ref={root}>
      <div className="model-combo-label">
        <span>{label}</span>
        {action ? (
          <button type="button" className="model-combo-action" disabled={action.disabled || action.busy} onClick={action.onClick}>
            {action.busy ? "获取中…" : action.label}
          </button>
        ) : null}
      </div>
      <div className="model-combo-box">
        <input
          aria-label={ariaLabel}
          placeholder={placeholder}
          value={value}
          autoComplete="off"
          onChange={event => { onChange(event.target.value); setOpen(true); }}
          onKeyDown={event => { if (event.key === "Escape" && open) { event.stopPropagation(); setOpen(false); } }}
        />
        <button type="button" className="model-combo-toggle" aria-label={`展开${label}列表`} aria-expanded={open}
          onClick={() => setOpen(current => !current)}>
          <ChevronDownIcon size={14} />
        </button>
        {open ? (
          <ul className={"model-combo-list" + (dropUp ? " drop-up" : "")} role="listbox" aria-label={`${label}列表`}>
            {visible.length === 0 ? (
              <li className="model-combo-empty">{options.length === 0 ? "还没有模型列表，请先点右上角“获取模型列表”" : "没有匹配的模型，将使用你输入的名称"}</li>
            ) : visible.map(option => (
              <li key={option} role="option" aria-selected={option === value} className={option === value ? "selected" : ""}
                onMouseDown={event => event.preventDefault()}
                onClick={() => { onChange(option); setOpen(false); }}>{option}</li>
            ))}
          </ul>
        ) : null}
      </div>
      {hint ? <small role="status">{hint}</small> : null}
    </div>
  );
}
