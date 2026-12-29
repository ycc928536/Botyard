import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { Runtime } from "../types/app";
import { AgyAgentIcon, ClaudeAgentIcon, CodexAgentIcon } from "./AgentPicker";
import { CheckIcon, ChevronDownIcon } from "./Icons";

export type ModelChoices = { source: string; current: string; models: string[]; onSelect: (model: string) => void };

function shortModel(detail: string) {
  const id = detail.replace(/^SDK · /, "");
  const claude = /^claude-(sonnet|opus|haiku)-(\d+)(?:[-.](\d{1,2}))?(?:-\d{8})?$/i.exec(id);
  if (!claude) return id;
  const name = claude[1][0].toUpperCase() + claude[1].slice(1);
  return name + " " + claude[2] + (claude[3] ? "." + claude[3] : "");
}

function RuntimeDot({ runtime }: { runtime?: Runtime }) {
  if (runtime === "codex") return <CodexAgentIcon />;
  if (runtime === "agy") return <AgyAgentIcon />;
  if (runtime === "sdk") return <ClaudeAgentIcon />;
  return null;
}

/** The composer's model button: a menu when the current endpoint has several models, otherwise a shortcut to the dialog. */
export function ModelMenu({ label, detail, runtime, choices, disabled, onOpenDialog, onDone }: {
  label: string;
  detail: string;
  runtime?: Runtime;
  choices?: ModelChoices;
  disabled: boolean;
  onOpenDialog: (anchor?: HTMLElement | null) => void;
  /** Called after a pick, so typing can go on. */
  onDone: () => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const hasMenu = !!choices && choices.models.length > 1;
  const open = isOpen && hasMenu && !disabled;

  useEffect(() => { if (disabled) setIsOpen(false); }, [disabled]);
  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setIsOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (!hasMenu || disabled) return;
    if (event.key === "Escape" && open) {
      event.stopPropagation();
      setIsOpen(false);
      trigger.current?.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]'));
    if (!items.length) { setIsOpen(true); return; }
    const index = items.findIndex(item => item === document.activeElement);
    items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  }

  return (
    <div className="model-picker" ref={root} onKeyDown={navigate}>
      <button ref={trigger} type="button" className="model-summary" aria-label={`当前模型 ${label}`} title={detail}
        aria-haspopup={hasMenu ? "menu" : "dialog"} aria-expanded={hasMenu ? open : undefined} disabled={disabled}
        onClick={() => hasMenu ? setIsOpen(value => !value) : onOpenDialog(trigger.current)}>
        <RuntimeDot runtime={runtime} />
        <span>{shortModel(detail)}</span>
        <ChevronDownIcon size={12} />
      </button>
      {open && (
        <div className="permission-menu model-menu" role="menu" aria-label="切换模型">
          <small className="model-menu-title">{choices.source}</small>
          {choices.models.map(model => {
            const active = model === choices.current;
            return (
              <button type="button" role="menuitemradio" aria-checked={active} autoFocus={active} key={model} title={model}
                className={active ? "active" : ""}
                onClick={() => {
                  setIsOpen(false);
                  if (!active) choices.onSelect(model);
                  onDone();
                }}>
                <span className="model-menu-name">{model}</span>
                {active && <CheckIcon size={14} />}
              </button>
            );
          })}
          <button type="button" role="menuitem" className="model-menu-more" onClick={() => { setIsOpen(false); onOpenDialog(trigger.current); }}>
            更换接入或添加模型…
          </button>
        </div>
      )}
    </div>
  );
}

const EFFORT_LABELS: Record<string, string> = {
  "": "默认",
  low: "低",
  medium: "中",
  high: "高",
  max: "最高",
  xhigh: "最高"
};

function EffortGaugeIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4.5 16.5a8.5 8.5 0 1 1 15 0" />
      <path d="M12 14l3.6-4.4" />
      <circle cx="12" cy="14" r="1.4" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Mira-style compact reasoning effort dropdown pill sitting next to the model selector. */
export function EffortMenu({ value, maxKey = "max", disabled, onChange, onDone }: {
  value: string;
  maxKey?: "max" | "xhigh";
  disabled: boolean;
  onChange: (effort: string) => void;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);

  const options = [
    { value: "", label: "默认", hint: "使用模型默认推理强度" },
    { value: "low", label: "低", hint: "low · 更快响应" },
    { value: "medium", label: "中", hint: "medium · 速度与深度平衡" },
    { value: "high", label: "高", hint: "high · 复杂推理" },
    { value: maxKey, label: "最高", hint: `${maxKey} · 深度思考` }
  ];
  const currentLabel = EFFORT_LABELS[value] ?? value;

  return (
    <div className="effort-picker" ref={root} onKeyDown={event => {
      if (event.key === "Escape" && open) {
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }
    }}>
      <button
        ref={trigger}
        type="button"
        className="effort-pill"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`推理强度 ${currentLabel}`}
        title={`推理强度：${currentLabel}`}
        disabled={disabled}
        onClick={() => setOpen(v => !v)}
      >
        <EffortGaugeIcon />
        <span>{currentLabel}</span>
        <ChevronDownIcon size={11} />
      </button>
      {open && (
        <div className="permission-menu effort-menu" role="menu" aria-label="推理强度">
          {options.map(opt => {
            const active = opt.value === value;
            return (
              <button
                type="button"
                key={opt.value}
                role="menuitemradio"
                aria-checked={active}
                className={active ? "active" : ""}
                onClick={() => {
                  setOpen(false);
                  if (!active) onChange(opt.value);
                  onDone();
                }}
              >
                <span className="permission-option">
                  {opt.label}
                  <small>{opt.hint}</small>
                </span>
                {active && <CheckIcon size={14} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
