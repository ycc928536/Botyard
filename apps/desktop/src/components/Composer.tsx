import { useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { ArrowUpIcon, ChevronDownIcon, PaperclipIcon } from "./Icons";

const permissionModes = [
  { value: "default", label: "默认审批" },
  { value: "acceptEdits", label: "自动接受编辑" },
  { value: "plan", label: "计划模式" },
  { value: "dontAsk", label: "不询问" },
  { value: "auto", label: "自动判断" }
];

type ComposerProps = {
  value: string;
  contextReferences: string[];
  disabled?: boolean;
  modelLabel: string;
  permissionMode: string;
  onChange: (value: string) => void;
  onAddContext: (reference: string) => void;
  onRemoveContext: (reference: string) => void;
  onOpenModelSwitch: () => void;
  onPermissionModeChange: (value: string) => void;
  onSubmit: () => void;
};

export function Composer({
  value,
  contextReferences,
  disabled = false,
  modelLabel,
  permissionMode,
  onChange,
  onAddContext,
  onRemoveContext,
  onOpenModelSwitch,
  onPermissionModeChange,
  onSubmit
}: ComposerProps) {
  const [isPermissionMenuOpen, setIsPermissionMenuOpen] = useState(false);
  const [isContextDialogOpen, setIsContextDialogOpen] = useState(false);
  const [contextReference, setContextReference] = useState("");
  const canSubmit = (value.trim().length > 0 || contextReferences.length > 0) && !disabled;
  const currentPermissionMode = permissionModes.find((mode) => mode.value === permissionMode) ?? permissionModes[0];

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    onSubmit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSubmit) onSubmit();
  }

  function handleSelectPermissionMode(nextPermissionMode: string) {
    onPermissionModeChange(nextPermissionMode);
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

  function handleAddContext(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedReference = contextReference.trim();
    if (!trimmedReference) return;
    onAddContext(trimmedReference);
    setContextReference("");
    setIsContextDialogOpen(false);
  }

  function fileNameFromPath(path: string): string {
    return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
  }

  return (
    <>
      <form className="composer" onSubmit={handleSubmit}>
        {contextReferences.length > 0 ? (
          <div className="composer-context-list" aria-label="已添加上下文">
            {contextReferences.map((reference) => (
              <span className="composer-context-chip" key={reference}>
                <span className="composer-context-icon" aria-hidden="true" />
                <span>
                  <strong>{fileNameFromPath(reference)}</strong>
                  <small>{reference}</small>
                </span>
                <button
                  type="button"
                  aria-label={`移除上下文 ${fileNameFromPath(reference)}`}
                  disabled={disabled}
                  onClick={() => onRemoveContext(reference)}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        ) : null}
        <textarea
          placeholder="要求后续变更"
          rows={2}
          disabled={disabled}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyDown}
        />
        <div className="composer-footer">
          <div className="composer-left">
            <button
              type="button"
              aria-label="添加上下文"
              className="context-trigger"
              disabled={disabled}
              onClick={handleOpenContextPicker}
            >
              <PaperclipIcon size={18} />
            </button>
            <div className="permission-picker">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={isPermissionMenuOpen}
                aria-label={`权限模式 ${currentPermissionMode.label}`}
                className="approval-mode"
                disabled={disabled}
                onClick={() => setIsPermissionMenuOpen((isOpen) => !isOpen)}
              >
                {currentPermissionMode.label}
                <ChevronDownIcon size={12} />
              </button>
              {isPermissionMenuOpen ? (
                <div className="permission-menu" role="menu">
                  {permissionModes.map((mode) => (
                    <button
                      key={mode.value}
                      type="button"
                      role="menuitem"
                      className={mode.value === currentPermissionMode.value ? "active" : ""}
                      onClick={() => handleSelectPermissionMode(mode.value)}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
          <div className="composer-right">
            <span className="model-dot" />
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={`当前模型 ${modelLabel}`}
              className="model-summary"
              onClick={onOpenModelSwitch}
            >
              {modelLabel}
            </button>
            <button type="submit" className="send-button" disabled={!canSubmit} aria-label="Send message">
              <ArrowUpIcon size={18} />
            </button>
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
            <form className="context-dialog-body" onSubmit={handleAddContext}>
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
