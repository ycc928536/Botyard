import "./composer.css";
import { BotAvatar } from "./BotAvatar";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ClipboardEvent, FormEvent, KeyboardEvent } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { ArrowUpIcon, CheckIcon, ChevronDownIcon, FileIcon, PaperclipIcon, ShieldIcon, XIcon } from "./Icons";
import { fileNameFromPath } from "../utils/misc";
import { imageFilesFromClipboard, savePastedImage } from "../services/attachments";
import { PERMISSION_MODE_OPTIONS } from "../constants";
import type { PermissionMode } from "@app/protocol";

type ComposerProps = {
  value: string;
  contextReferences: string[];
  disabled?: boolean;
  modelLabel: string;
  modelDetail?: string;
  members?: {id:string; name:string; emoji?:string; lead:boolean}[];
  chatOnly?: boolean;
  projectPicker?: React.ReactNode;
  contextButton?: React.ReactNode;
  permissionMode: PermissionMode;
  onChange: (value: string) => void;
  onAddContext: (reference: string) => void;
  onRemoveContext: (reference: string) => void;
  onOpenModelSwitch: () => void;
  onPermissionModeChange: (value: PermissionMode) => void;
  onSubmit: (interrupt?: boolean) => void;
  queueEnabled?: boolean;
  steerEnabled?: boolean;
  stopLabel?: string;
  onStop?: () => void;
};

export function Composer({
  value,
  contextReferences,
  disabled = false,
  modelLabel,
  modelDetail, members = [],
  chatOnly, projectPicker, contextButton, permissionMode,
  onChange,
  onAddContext,
  onRemoveContext,
  onOpenModelSwitch,
  onPermissionModeChange,
  onSubmit, queueEnabled, steerEnabled,
  stopLabel = "停止生成", onStop
}: ComposerProps) {
  const [isPermissionMenuOpen, setIsPermissionMenuOpen] = useState(false);
  const [isContextDialogOpen, setIsContextDialogOpen] = useState(false);
  const [contextReference, setContextReference] = useState("");
  const controlsLocked = disabled || !!onStop;
  const canSubmit = (value.trim().length > 0 || contextReferences.length > 0) && !disabled;
  const currentPermissionMode = PERMISSION_MODE_OPTIONS.find((mode) => mode.value === permissionMode) ?? PERMISSION_MODE_OPTIONS[0];

  const editor = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(-1);
  const [choice, setChoice] = useState(0);
  const match = caret < 0 ? null : /(?:^|[\s，。！？、,;；:：])[@＠]([^\s@＠]*)$/u.exec(value.slice(0,caret));
  const suggestions = match ? members.filter(m => m.name.toLowerCase().includes(match[1]!.toLowerCase())) : [];
  const selected = choice < suggestions.length ? choice : 0;
  function mention(name:string) {
    if (!match) return;
    const next = value.slice(0, caret-match[1]!.length-1) + "@" + name + " ";
    onChange(next + value.slice(caret).replace(/^ /, ""));
    setCaret(-1);
    requestAnimationFrame(() => {
      editor.current?.focus();
      editor.current?.setSelectionRange(next.length, next.length);
    });
  }
  const picker = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const input = editor.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = input.scrollHeight + "px";
  }, [value]);

  useEffect(() => {
    if (controlsLocked) setIsPermissionMenuOpen(false);
  }, [controlsLocked]);

  useEffect(() => {
    if (!isPermissionMenuOpen) return;
    function dismiss(event: Event) {
      if (event.target instanceof Node && !picker.current?.contains(event.target)) {
        setIsPermissionMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [isPermissionMenuOpen]);

  function navigatePermissions(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" && isPermissionMenuOpen) {
      event.stopPropagation();
      setIsPermissionMenuOpen(false);
      trigger.current?.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    if (!items.length) {
      setIsPermissionMenuOpen(true);
      return;
    }
    const index = items.findIndex(item => item === document.activeElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    items[(index + step + items.length) % items.length]?.focus();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    onSubmit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (suggestions.length && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229 && !event.shiftKey &&
        ["ArrowUp","ArrowDown","Escape","Enter","Tab"].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") setCaret(-1);
      else if (event.key.startsWith("Arrow")) {
        const index = (selected + (event.key === "ArrowDown" ? 1 : -1) + suggestions.length) % suggestions.length;
        setChoice(index);
        document.getElementById("member-option-" + index)?.scrollIntoView?.({block:"nearest"});
      } else if (!event.repeat) mention(suggestions[selected]!.name);
      return;
    }
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    event.preventDefault();
    if (canSubmit && !event.repeat) {
      if (queueEnabled && onStop && (event.metaKey || event.ctrlKey)) onSubmit(true);
      else onSubmit();
    }
  }

  function handleSelectPermissionMode(nextPermissionMode: PermissionMode) {
    if (controlsLocked) return;
    onPermissionModeChange(nextPermissionMode);
    editor.current?.focus();
    setIsPermissionMenuOpen(false);
  }

  async function handleOpenContextPicker() {
    try {
      const selectedReferences = await open({
        directory: false,
        multiple: true,
        title: "选择要添加到上下文的文件"
      });
      const references = Array.isArray(selectedReferences)
        ? selectedReferences
        : selectedReferences
          ? [selectedReferences]
          : [];
      if (references.length === 0) return;
      references.forEach((reference) => onAddContext(reference));
    } catch {
      setIsContextDialogOpen(true);
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const images = imageFilesFromClipboard(event.clipboardData);
    if (images.length === 0 || disabled) return;
    event.preventDefault();
    for (const image of images) {
      savePastedImage(image).then(onAddContext).catch(error => window.alert("图片粘贴失败：" + (error instanceof Error ? error.message : String(error))));
    }
  }

  function handleAddContext(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedReference = contextReference.trim();
    if (!trimmedReference) return;
    onAddContext(trimmedReference);
    setContextReference("");
    setIsContextDialogOpen(false);
  }

  return (
    <>
      <form className="composer" onSubmit={handleSubmit}>
        {contextReferences.length > 0 ? (
          <div className="composer-context-list" aria-label="已添加上下文">
            {contextReferences.map((reference) => (
              <span className="composer-context-chip" key={reference} title={reference}>
                <FileIcon size={14} />
                <strong>{fileNameFromPath(reference)}</strong>
                <button
                  type="button"
                  aria-label={`移除上下文 ${fileNameFromPath(reference)}`}
                  disabled={disabled}
                  onClick={() => onRemoveContext(reference)}
                >
                  <XIcon size={13} />
                </button>
              </span>
            ))}
          </div>
        ) : null}
        <textarea
          ref={editor}
          aria-label="任务输入"
          title={onStop && steerEnabled ? "Enter 直接发送到当前运行中会话，⌘ / Ctrl + Enter 打断并发送" : onStop && queueEnabled ? "Enter 排队，⌘ / Ctrl + Enter 打断并发送" : onStop ? "Enter 打断当前回复并发送，Shift + Enter 换行" : "Enter 发送，Shift + Enter 换行"}
          placeholder="描述任务、提出问题，或添加文件作为上下文"
          rows={1}
          disabled={disabled}
          value={value}
          aria-controls={suggestions.length ? "group-mentions" : undefined}
          aria-activedescendant={suggestions.length ? "member-option-" + selected : undefined}
          onBlur={() => setCaret(-1)}
          onSelect={e => setCaret(e.currentTarget.selectionStart)}
          onChange={event => {
            setCaret(event.target.selectionStart);
            setChoice(0);
            onChange(event.target.value);
          }}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
        />
        {suggestions.length > 0 && <div className="group-mentions" role="listbox" id="group-mentions" aria-label="群成员">
          {suggestions.map((member,i) => <button key={member.id} type="button" tabIndex={-1}
            role="option" id={"member-option-"+i} aria-selected={i === selected}
            onMouseDown={e => e.preventDefault()} onClick={() => mention(member.name)}>
            <BotAvatar name={member.name} emoji={member.emoji} />{member.name}
            <small>{member.lead ? "协调员" : "成员"}</small>
          </button>)}
        </div>}
        <div className="composer-footer">
          <div className="composer-left">
            {!chatOnly && (
              <button
                type="button"
                aria-label="添加上下文"
                title="添加上下文文件"
                className="context-trigger"
                disabled={disabled}
                onClick={handleOpenContextPicker}
              >
                <PaperclipIcon size={16} />
              </button>
            )}
            {projectPicker}
            {!chatOnly && (
              <div className="permission-picker" ref={picker} onKeyDown={navigatePermissions}>
                <button
                  ref={trigger}
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={isPermissionMenuOpen}
                  aria-label={`权限模式 ${currentPermissionMode.label}`}
                  className="approval-mode"
                  disabled={controlsLocked}
                  onClick={() => setIsPermissionMenuOpen((isOpen) => !isOpen)}
                >
                  <ShieldIcon size={14} />
                  <span>{currentPermissionMode.label}</span>
                  <ChevronDownIcon size={12} />
                </button>
                {isPermissionMenuOpen ? (
                  <div className="permission-menu" role="menu">
                    {PERMISSION_MODE_OPTIONS.map((mode) => (
                      <button
                        key={mode.value}
                        type="button"
                        role="menuitem"
                        autoFocus={mode.value === currentPermissionMode.value}
                        className={mode.value === currentPermissionMode.value ? "active" : ""}
                        onClick={() => handleSelectPermissionMode(mode.value)}
                      >
                        {mode.label}
                        {mode.value === currentPermissionMode.value && <CheckIcon size={14} />}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            )}
          </div>
          <div className="composer-right">
            {onStop && !disabled && <span className="composer-hint">{steerEnabled ? "Enter 直接发送 · ⌘/Ctrl ↵ 打断" : queueEnabled ? "Enter 排队 · ⌘/Ctrl ↵ 打断" : "Enter 打断并发送"}</span>}
            {contextButton}
            {contextButton && <span className="composer-sep" aria-hidden="true" />}
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={`当前模型 ${modelLabel}`}
              className="model-summary"
              title={modelDetail || modelLabel}
              disabled={controlsLocked}
              onClick={onOpenModelSwitch}
            >
              <span>{modelDetail || modelLabel}</span>
              <ChevronDownIcon size={12} />
            </button>
            {onStop && queueEnabled && canSubmit && <button type="button" className="wb-launch" title="⌘ / Ctrl + Enter" onClick={()=>onSubmit(true)}>打断并发送</button>}
            {onStop && (
              <button key="stop" type="button" className="composer-stop" aria-label={stopLabel} title={stopLabel} onClick={onStop}>
                <span aria-hidden="true" />
              </button>
            )}
            {(!onStop || canSubmit) && (
              <button key="send" type="submit" className="send-button" disabled={!canSubmit} aria-label={steerEnabled && onStop ? "直接发送" : queueEnabled && onStop ? "排队发送" : onStop ? "打断并发送" : "Send message"} title={steerEnabled && onStop ? "直接发送到当前运行中会话 (Enter)" : queueEnabled && onStop ? "排队发送 (Enter)" : onStop ? "打断当前回复并发送 (Enter)" : "发送 (Enter)"}>
                <ArrowUpIcon size={17} />
              </button>
            )}
          </div>
        </div>
      </form>
      {isContextDialogOpen ? (
        <div className="context-dialog-backdrop" role="presentation">
          <div className="context-dialog" role="dialog" aria-modal="true" aria-label="添加上下文">
            <div className="context-dialog-header">
              <strong>添加上下文</strong>
              <button type="button" aria-label="关闭添加上下文" onClick={() => setIsContextDialogOpen(false)}>×</button>
            </div>
            <form className="context-dialog-body" onKeyDown={(event) => { if (event.key === "Escape") setIsContextDialogOpen(false); }} onSubmit={handleAddContext}>
              <label>
                <span>文件或目录路径</span>
                <input
                  autoFocus
                  value={contextReference}
                  onChange={(event) => setContextReference(event.target.value)}
                />
              </label>
              <div className="context-dialog-actions">
                <button type="button" onClick={() => setIsContextDialogOpen(false)}>取消</button>
                <button type="submit" disabled={!contextReference.trim()}>添加到输入</button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
