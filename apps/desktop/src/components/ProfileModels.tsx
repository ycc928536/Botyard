import { useEffect, useRef, useState, type ReactNode } from "react";
import { fetchModelList } from "../services/modelList";
import type { ModelProfile } from "../types/app";
import { CheckIcon } from "./Icons";
import { profileModels, type ProfileDraft } from "./settings/shared";
import "./profileModels.css";

const SHOWN = 60;

type ProfileModelsProps = {
  profile: Pick<ModelProfile, "model" | "models" | "baseUrl" | "apiKey">;
  /** Names the provider for screen readers. */
  label: string;
  disabled?: boolean;
  /** "chips" (default) for compact inline badges; "list" for Mira-style single-column model rows. */
  variant?: "chips" | "list";
  /** Optional live search filter applied to displayed models. */
  filter?: string;
  /** Optional decorative vendor icon rendered before each model in list mode. */
  renderIcon?: (model: string) => ReactNode;
  onSelect: (model: string) => void;
  /** Called with a model taken from the provider's list or typed in. */
  onAdd: (model: string) => void;
  onRemove?: (model: string) => void;
};

/** The models of one endpoint: click to switch, or add more from what the provider offers. */
export function ProfileModels({
  profile,
  label,
  disabled,
  variant = "chips",
  filter = "",
  renderIcon,
  onSelect,
  onAdd,
  onRemove
}: ProfileModelsProps) {
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<string[]>([]);
  const [status, setStatus] = useState("");
  const request = useRef(0);
  const addButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  // The field that had the focus is gone; without this the dialog no longer hears Escape.
  useEffect(() => {
    if (!adding && returnFocus.current) addButton.current?.focus();
    returnFocus.current = adding;
  }, [adding]);
  const models = profileModels(profile);
  const current = profile.model.trim();
  const filterNeedle = filter.trim().toLowerCase();
  const visibleModels = filterNeedle
    ? models.filter(model => model.toLowerCase().includes(filterNeedle))
    : models;

  async function load() {
    const id = ++request.current;
    setStatus("正在获取模型列表…");
    try {
      const list = await fetchModelList(profile.baseUrl, profile.apiKey);
      if (id !== request.current) return;
      setOptions(list);
      setStatus("");
    } catch (error) {
      if (id === request.current) setStatus("获取列表失败，可直接输入模型 ID。" + (error instanceof Error ? error.message : String(error)));
    }
  }

  function open() {
    setAdding(true);
    setOptions([]);
    if (profile.apiKey.trim()) void load();
    else setStatus("填写 Key 后可获取列表，也可直接输入模型 ID。");
  }

  function close() {
    request.current++;
    setAdding(false);
    setQuery("");
  }

  function add(model: string) {
    if (!model.trim()) return;
    onAdd(model.trim());
    close();
  }

  const needle = query.trim().toLowerCase();
  const matches = options.filter(id => !models.includes(id) && id.toLowerCase().includes(needle));
  const isList = variant === "list";

  return (
    <div className={isList ? "profile-models profile-models-vertical" : "profile-models"}>
      <div className={isList ? "profile-models-rows" : "profile-models-list"} role="group" aria-label={`${label} 的模型`}>
        {visibleModels.map(model => {
          const active = model === current;
          return (
            <span className={isList ? "profile-model-row" : "profile-model"} key={model} data-current={active || undefined}>
              <button type="button" aria-pressed={active} disabled={disabled} title={model} onClick={() => onSelect(model)}>
                {isList && renderIcon && <span className="profile-model-glyph" aria-hidden="true">{renderIcon(model)}</span>}
                <span className="profile-model-name">{model}</span>
                {isList && active && <span className="profile-model-check" aria-hidden="true"><CheckIcon size={14} /></span>}
              </button>
              {onRemove && !active && (
                <button type="button" className="profile-model-remove" aria-label={`移除 ${model}`} disabled={disabled} onClick={() => onRemove(model)}>×</button>
              )}
            </span>
          );
        })}
        {!adding && <button ref={addButton} type="button" className="profile-model-add" disabled={disabled} onClick={open}>＋ 添加模型</button>}
      </div>
      {adding && (
        <div className="profile-model-picker" onKeyDown={event => {
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
        }}>
          <div>
            <input autoFocus aria-label="搜索或输入模型 ID" placeholder="搜索或输入模型 ID" spellCheck={false} autoComplete="off"
              value={query} onChange={event => setQuery(event.target.value)}
              onKeyDown={event => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                // Inside an editor form, Enter must not submit the whole form.
                event.preventDefault();
                add(query);
              }} />
            <button type="button" disabled={!query.trim()} onClick={() => add(query)}>添加</button>
            <button type="button" onClick={close}>取消</button>
          </div>
          {status && <small role="status">{status}</small>}
          {matches.length > 0 && (
            <ul aria-label="供应商提供的模型">
              {matches.slice(0, SHOWN).map(id => <li key={id}><button type="button" onClick={() => add(id)}>{id}</button></li>)}
            </ul>
          )}
          {matches.length > SHOWN && <small>还有 {matches.length - SHOWN} 个，请输入关键字筛选</small>}
        </div>
      )}
    </div>
  );
}

/** The same list inside a profile editor, where nothing applies until the form is saved. */
export function ProfileModelsField({ draft, disabled, onChange }: {
  draft: ProfileDraft;
  disabled?: boolean;
  onChange: (patch: Pick<ProfileDraft, "models"> & Partial<Pick<ProfileDraft, "model">>) => void;
}) {
  const models = profileModels(draft);
  return (
    <div className="add-profile-field">
      <span>可切换的模型</span>
      <ProfileModels profile={draft} label={draft.name.trim() || "此配置"} disabled={disabled}
        onSelect={model => onChange({ model, models })}
        onAdd={model => onChange({ models: [...new Set([...models, model])], ...(draft.model.trim() ? {} : { model }) })}
        onRemove={model => onChange({ models: models.filter(id => id !== model) })} />
      <small>共用此配置的地址和 Key，点击即设为当前模型</small>
    </div>
  );
}
