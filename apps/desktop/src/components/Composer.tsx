import { useSkillSuggestions, type SkillContext } from "./useSkillSuggestions";
import "./composer.css";
import { BotAvatar } from "./BotAvatar";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ClipboardEvent, FormEvent, KeyboardEvent } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { ArrowUpIcon, CheckIcon, ChevronDownIcon, FileIcon, FolderIcon, PaperclipIcon, ShieldIcon, XIcon } from "./Icons";
import { fileNameFromPath } from "../utils/misc";
import { imageFilesFromClipboard, savePastedImage } from "../services/attachments";
import { PERMISSION_MODE_OPTIONS } from "../constants";
import type { PermissionMode } from "@app/protocol";

function parentHint(reference: string) {
  const parts = reference.replace(/\/+$/, "").split("/").filter(Boolean);
  if (parts.length < 2) return "";
  return parts.slice(-3, -1).join("/");
}

type ComposerProps = {
  skillContext?: SkillContext;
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
  /** The running task accepts a permission switch, so the picker stays usable. */
  livePermission?: boolean;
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
  modelDetail, members = [], skillContext,
  chatOnly, projectPicker, contextButton, permissionMode, livePermission,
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
  const [isContextMenuOpen, setIsContextMenuOpen] = useState(false);
  const contextMenu = useRef<HTMLDivElement>(null);
  const folderReferences = useRef(new Set<string>());
  const [contextReference, setContextReference] = useState("");
  const controlsLocked = disabled || !!onStop;
  const permissionLocked = livePermission ? false : controlsLocked;
  const canSubmit = (value.trim().length > 0 || contextReferences.length > 0) && !disabled;
  const currentPermissionMode = PERMISSION_MODE_OPTIONS.find((mode) => mode.value === permissionMode) ?? PERMISSION_MODE_OPTIONS[0];

  const editor = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(-1);
  const [choice, setChoice] = useState(0);
  const match = caret < 0 ? null : /(?:^|[\s，。！？、,;；:：])[@＠]([^\s@＠]*)$/u.exec(value.slice(0,caret));
  const slash = skillContext && caret >= 1 && caret === value.length ? /^\/([^\s/]*)$/.exec(value) : null;
  const skills = useSkillSuggestions(skillContext, !!slash);
  const suggestions = slash ? skills.options.filter(item =>
    (item.name + " " + item.description).toLowerCase().includes(slash[1]!.toLowerCase())) : match ? members.filter(m => m.name.toLowerCase().includes(match[1]!.toLowerCase())) : [];
  const selected = choice < suggestions.length ? choice : 0;
  function mention(name:string) {
    if (!match && !slash) return;
    const next = slash ? "/" + name + " " : value.slice(0, caret-match![1]!.length-1) + "@" + name + " ";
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
    input.style.overflowY = "hidden";
    input.style.height = "auto";
    const border = input.offsetHeight - input.clientHeight;
    input.style.height = Math.ceil(input.scrollHeight) + border + "px";
    // Only once CSS max-height clips the content is there anything to scroll.
    if (input.scrollHeight > input.clientHeight) input.style.overflowY = "auto";
  }, [value]);

  useEffect(() => {
    if (permissionLocked) setIsPermissionMenuOpen(false);
  }, [permissionLocked]);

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
    if (slash && event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing &&
        (!slash[1] || skills.loading) && !suggestions.length) {
      event.preventDefault();
      return;
    }
    if (slash && !suggestions.length && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setCaret(-1);
      return;
    }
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
    if (permissionLocked) return;
    onPermissionModeChange(nextPermissionMode);
    editor.current?.focus();
    setIsPermissionMenuOpen(false);
  }

  useEffect(() => {
    if (!isContextMenuOpen) return;
    const onPointerDown = (event: Event) => {
      if (event.target instanceof Node && !contextMenu.current?.contains(event.target)) setIsContextMenuOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setIsContextMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isContextMenuOpen]);

  async function handleOpenContextPicker(directory = false) {
    setIsContextMenuOpen(false);
    try {
      const selectedReferences = await open({
        directory,
        multiple: true,
        title: directory ? "选择要添加到上下文的文件夹" : "选择要添加到上下文的文件"
      });
      const references = Array.isArray(selectedReferences)
        ? selectedReferences
        : selectedReferences
          ? [selectedReferences]
          : [];
      if (references.length === 0) return;
      if (directory) references.forEach((reference) => folderReferences.current.add(reference));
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
      savePastedImage(image, { chatOnly }).then(onAddContext).catch(error => window.alert("图片粘贴失败：" + (error instanceof Error ? error.message : String(error))));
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
                {(folderReferences.current.has(reference) || reference.endsWith("/")) ? <FolderIcon size={14} /> : <FileIcon size={14} />}
                <span className="composer-context-name">
                  <strong>{fileNameFromPath(reference)}</strong>
                  {parentHint(reference) && <small>{parentHint(reference)}</small>}
                </span>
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
          placeholder={chatOnly ? "输入消息，也可以粘贴图片" : skillContext ? "描述任务，输入 / 搜索技能，或添加文件作为上下文" : "描述任务、提出问题，或添加文件作为上下文"}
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
        {slash && !suggestions.length && <div className="group-mentions" role="status"><small>{skills.status}</small></div>}
        {suggestions.length > 0 && <div className="group-mentions" role="listbox" id="group-mentions" aria-label={slash ? "技能" : "群成员"}>
          {suggestions.map((member,i) => <button key={member.id} type="button" tabIndex={-1}
            role="option" id={"member-option-"+i} aria-selected={i === selected}
            onMouseDown={e => e.preventDefault()} onClick={() => mention(member.name)}>
            {"description" in member ? <>
              <strong>/{member.name}</strong><small className="skill-summary">{member.description}</small>
            </> : <>
              <BotAvatar name={member.name} emoji={member.emoji} />{member.name}
              <small>{member.lead ? "协调员" : "成员"}</small>
            </>}
          </button>)}
        </div>}
        <div className="composer-footer">
          <div className="composer-left">
            {!chatOnly && (
              <div className="context-add" ref={contextMenu}>
                <button
                  type="button"
                  aria-label="添加上下文"
                  aria-haspopup="menu"
                  aria-expanded={isContextMenuOpen}
                  title="添加上下文文件"
                  className="context-trigger"
                  disabled={disabled}
                  onClick={() => setIsContextMenuOpen(open => !open)}
                >
                  <PaperclipIcon size={16} />
                </button>
                {isContextMenuOpen && (
                  <div className="context-add-menu" role="menu" aria-label="添加上下文">
                    <button type="button" role="menuitem" onClick={() => handleOpenContextPicker(false)}>
                      <FileIcon size={15} /><span>选择文件<small>从磁盘挑选一个或多个文件</small></span>
                    </button>
                    <button type="button" role="menuitem" onClick={() => handleOpenContextPicker(true)}>
                      <FolderIcon size={15} /><span>选择文件夹<small>把整个目录作为参考</small></span>
                    </button>
                    <button type="button" role="menuitem" onClick={() => { setIsContextMenuOpen(false); setIsContextDialogOpen(true); }}>
                      <PaperclipIcon size={15} /><span>输入路径<small>手动填写文件或目录路径</small></span>
                    </button>
                  </div>
                )}
              </div>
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
                  disabled={permissionLocked}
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
                        aria-label={mode.label}
                        aria-describedby={`permission-mode-${mode.value}`}
                        autoFocus={mode.value === currentPermissionMode.value}
                        className={mode.value === currentPermissionMode.value ? "active" : ""}
                        onClick={() => handleSelectPermissionMode(mode.value)}
                      >
                        <span className="permission-option">{mode.label}<small id={`permission-mode-${mode.value}`}>{mode.description}</small></span>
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
              <button key="send" type="submit" className="send-button" disabled={!canSubmit} aria-label={steerEnabled && onStop ? "直接发送" : queueEnabled && onStop ? "排队发送" : onStop ? "打断并发送" : "发送消息"} title={steerEnabled && onStop ? "直接发送到当前运行中会话 (Enter)" : queueEnabled && onStop ? "排队发送 (Enter)" : onStop ? "打断当前回复并发送 (Enter)" : "发送 (Enter)"}>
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
