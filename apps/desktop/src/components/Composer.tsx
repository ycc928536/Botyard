import {estimate} from "./ContextPanel";
import {useStableCallback} from "../utils/useStableCallback";
import { useSkillSuggestions, type SkillContext } from "./useSkillSuggestions";
import "./composer.css";
import { BotAvatar } from "./BotAvatar";
import { FileTypeIcon } from "./FileTypeIcon";
import { EffortMenu, ModelMenu, type ModelChoices } from "./ModelMenu";
import type { Runtime } from "../types/app";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ClipboardEvent, DragEvent, FormEvent, KeyboardEvent } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { ArrowUpIcon, CheckIcon, ChevronDownIcon, FileIcon, FolderIcon, PaperclipIcon, ShieldIcon, XIcon } from "./Icons";
import { fileNameFromPath } from "../utils/misc";
import { isTauriRuntime } from "../utils/botStore";
import { searchWorkspaceFiles } from "../utils/workspaceFiles";
import { loadPromptTemplates } from "../utils/promptTemplates";
import { imageFilesFromClipboard, savePastedImage } from "../services/attachments";
import { PERMISSION_MODE_OPTIONS } from "../constants";
import type { PermissionMode } from "@app/protocol";

function fitDraft(input: HTMLTextAreaElement, expanded = false) {
  if (expanded) {
    input.style.height = "";
    input.style.overflowY = "auto";
    return;
  }
  input.style.overflowY = "hidden";
  input.style.height = "auto";
  const border = input.offsetHeight - input.clientHeight;
  input.style.height = Math.ceil(input.scrollHeight) + border + "px";
  if (input.scrollHeight > input.clientHeight) input.style.overflowY = "auto";
}

function decodeDroppedFileUri(uri: string): string | undefined {
  const trimmed = uri.trim();
  if (!trimmed.startsWith("file://")) return undefined;
  try {
    return decodeURIComponent(trimmed.replace(/^file:\/\//, ""));
  } catch {
    return trimmed.replace(/^file:\/\//, "");
  }
}

const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|bmp|heic|svg)$/i;

function parentHint(reference: string) {
  const parts = reference.replace(/\/+$/, "").split("/").filter(Boolean);
  if (parts.length < 2) return "";
  return parts.slice(-3, -1).join("/");
}

type ComposerProps = {
  schedule?:(at:number)=>void;
  skillContext?: SkillContext;
  /** Workspace directory used for `@` fuzzy file search. */
  cwd?: string;
  value: string;
  contextReferences: string[];
  disabled?: boolean;
  modelLabel: string;
  modelDetail?: string;
  runtime?: Runtime;
  effort?: string;
  effortMaxKey?: "max" | "xhigh";
  onEffortChange?: (effort: string) => void;
  /** The models of the endpoint in use, to switch without opening the dialog. */
  contextIndicator?: React.ReactNode;
  modelChoices?: ModelChoices;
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
  onOpenModelSwitch: (anchor?: HTMLElement | null) => void;
  onPermissionModeChange: (value: PermissionMode) => void;
  onSubmit: (interrupt?: boolean) => void;
  /** Predicted next user prompt shown inline as Claude-style ghost text (Tab to accept). */
  ghostSuggestion?: string;
  queueEnabled?: boolean;
  steerEnabled?: boolean;
  stopLabel?: string;
  onStop?: () => void;
};

export function Composer({
  cwd,schedule,
  value,
  contextReferences,
  disabled = false,
  modelLabel,
  modelDetail, runtime, effort = "", effortMaxKey = "max", onEffortChange, modelChoices, contextIndicator, members = [], skillContext,
  chatOnly, projectPicker, contextButton, permissionMode, livePermission,
  onChange,
  onAddContext,
  onRemoveContext,
  onOpenModelSwitch,
  onPermissionModeChange,
  onSubmit, ghostSuggestion, queueEnabled, steerEnabled,
  stopLabel = "停止生成", onStop
}: ComposerProps) {
  const [isPermissionMenuOpen, setIsPermissionMenuOpen] = useState(false);
  const [isContextDialogOpen, setIsContextDialogOpen] = useState(false);
  const [isContextMenuOpen, setIsContextMenuOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [attachment,attach]=useState("");
  const prefix=attachment&&value.startsWith(attachment)?attachment:"";
  const [time,setTime]=useState("");
  const [choosing,choose]=useState(false);
  const tokens=useMemo(()=>estimate(value),[value]);
  type Recognition={lang:string;onresult:(e:{results:{transcript:string}[][]})=>void;onerror:()=>void;onend:()=>void;start:()=>void;abort:()=>void};
  const Voice=(window as Window & {webkitSpeechRecognition?:new()=>Recognition}).webkitSpeechRecognition;
  const mic=useRef<Recognition|null>(null);
  const [listening,listen]=useState(false);
  const appendVoice=useStableCallback((text:string)=>{if(!disabled)onChange(value+text)});
  useEffect(()=>()=>{mic.current?.abort()},[]);
  function dictate(){
    editor.current?.focus();
    if(!Voice){window.alert("请使用 macOS 听写快捷键，在系统设置 → 键盘 → 听写中启用。");return}
    if(listening){mic.current?.abort();return}
    const speech=new Voice();mic.current=speech;speech.lang="zh-CN";
    speech.onresult=e=>appendVoice(e.results[0][0].transcript);
    speech.onerror=()=>{listen(false);window.alert("语音识别不可用，请检查麦克风权限或使用系统听写。")};
    speech.onend=()=>listen(false);
    try{speech.start();listen(true)}catch{listen(false)}
  }
  useEffect(()=>{if(attachment&&!prefix)attach("")},[prefix,attachment]);
  const [dragging, setDragging] = useState(false);
  const [fileMatches, setFileMatches] = useState<string[]>([]);
  const dragDepth = useRef(0);
  const formRef = useRef<HTMLFormElement>(null);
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
  const slash = caret >= 1 && caret === value.length ? /^\/([^\s/]*)$/.exec(value) : null;
  const skills = useSkillSuggestions(skillContext, !!(slash && skillContext));
  const fileSearchQuery = !slash && match && cwd && !chatOnly ? match[1]! : null;
  const promptTemplates = useMemo(() => (slash ? loadPromptTemplates() : []), [slash]);

  useEffect(() => {
    if (fileSearchQuery === null || !cwd) {
      setFileMatches([]);
      return;
    }
    let stale = false;
    const timer = window.setTimeout(() => {
      void searchWorkspaceFiles(cwd, fileSearchQuery, 14).then(results => {
        if (!stale) setFileMatches(results);
      });
    }, fileSearchQuery ? 60 : 0);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [cwd, fileSearchQuery]);

  type SuggestionItem =
    | { kind: "skill"; id: string; name: string; description: string }
    | { kind: "prompt"; id: string; name: string; description: string; content: string }
    | { kind: "member"; id: string; name: string; emoji?: string; lead: boolean }
    | { kind: "file"; id: string; name: string; path: string };

  const suggestions = useMemo<SuggestionItem[]>(() => {
    if (slash) {
      const needle = slash[1]!.toLowerCase();
      const skillItems: SuggestionItem[] = skillContext
        ? skills.options
          .filter(item => (item.name + " " + item.description).toLowerCase().includes(needle))
          .map(item => ({ kind: "skill", id: item.id, name: item.name, description: item.description }))
        : [];
      const promptItems: SuggestionItem[] = promptTemplates
        .filter(item => (item.command + " " + item.title + " " + item.content).toLowerCase().includes(needle))
        .map(item => ({ kind: "prompt", id: item.id, name: item.command, description: item.title, content: item.content }));
      return [...promptItems, ...skillItems];
    }
    if (!match) return [];
    const memberItems: SuggestionItem[] = members
      .filter(m => m.name.toLowerCase().includes(match[1]!.toLowerCase()))
      .map(m => ({ kind: "member", id: m.id, name: m.name, emoji: m.emoji, lead: m.lead }));
    const fileItems: SuggestionItem[] = fileSearchQuery !== null
      ? fileMatches.map(path => ({ kind: "file", id: `file:${path}`, name: path, path }))
      : [];
    return [...memberItems, ...fileItems];
  }, [slash, skillContext, skills.options, promptTemplates, match, members, fileSearchQuery, fileMatches]);

  const selected = choice < suggestions.length ? choice : 0;

  function pickSuggestion(item: SuggestionItem) {
    if (!match && !slash) return;
    if (item.kind === "prompt") {
      const nextValue = item.content;
      onChange(nextValue);
      setCaret(-1);
      requestAnimationFrame(() => {
        editor.current?.focus();
        editor.current?.setSelectionRange(nextValue.length, nextValue.length);
      });
      return;
    }
    if (item.kind === "file") {
      onAddContext(item.path);
      const tokenStart = caret - match![1]!.length - 1;
      const before = value.slice(0, tokenStart);
      const after = value.slice(caret);
      const nextValue = (before + after.replace(/^\s/, "")).replace(/\s{2,}$/, " ");
      onChange(nextValue);
      setCaret(-1);
      requestAnimationFrame(() => {
        editor.current?.focus();
        const pos = Math.min(tokenStart, nextValue.length);
        editor.current?.setSelectionRange(pos, pos);
      });
      return;
    }
    const next = slash ? "/" + item.name + " " : value.slice(0, caret - match![1]!.length - 1) + "@" + item.name + " ";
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
    if (editor.current) fitDraft(editor.current, expanded);
  }, [value, expanded]);

  useLayoutEffect(() => {
    const input = editor.current;
    if (!input) return;
    const resize = () => fitDraft(input, expanded);
    // Observe the form width, not the textarea height that we change ourselves.
    let width = input.clientWidth;
    const observer = typeof ResizeObserver !== "undefined" && new ResizeObserver(() => {
      if (width === input.clientWidth) return;
      width = input.clientWidth;
      resize();
    });
    if (observer && input.form) observer.observe(input.form);
    window.addEventListener("resize", resize);
    return () => {
      if (observer) observer.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, [expanded]);

  // Native Tauri drag-and-drop gives full filesystem paths from Finder.
  useEffect(() => {
    if (!isTauriRuntime() || disabled) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/webview")
      .then(({ getCurrentWebview }) => getCurrentWebview().onDragDropEvent((event) => {
        if (!active) return;
        const payload = event.payload;
        if (payload.type === "enter" || payload.type === "over") {
          setDragging(true);
        } else if (payload.type === "leave") {
          setDragging(false);
        } else if (payload.type === "drop") {
          setDragging(false);
          const rect = formRef.current?.getBoundingClientRect();
          if (rect && payload.position) {
            const scale = window.devicePixelRatio || 1;
            const x = payload.position.x / scale;
            const y = payload.position.y / scale;
            // Allow dropping anywhere on the active composer or conversation pane if visible.
            const overOtherSplit = document.querySelectorAll("form.composer").length > 1
              && (x < rect.left - 24 || x > rect.right + 24 || y < rect.top - 220 || y > rect.bottom + 40);
            if (overOtherSplit) return;
          }
          for (const droppedPath of payload.paths ?? []) {
            if (!droppedPath) continue;
            if (chatOnly && !IMAGE_EXT_RE.test(droppedPath)) continue;
            onAddContext(droppedPath);
          }
        }
      }))
      .then(stop => {
        if (active) unlisten = stop;
        else stop();
      })
      .catch(() => undefined);
    return () => {
      active = false;
      unlisten?.();
    };
  }, [chatOnly, disabled, onAddContext]);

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
    if ((event.key === "Tab" || event.key === "ArrowRight") && !value && ghostSuggestion && !disabled && !onStop && !event.shiftKey) {
      event.preventDefault();
      onChange(ghostSuggestion);
      requestAnimationFrame(() => {
        editor.current?.setSelectionRange(ghostSuggestion.length, ghostSuggestion.length);
      });
      return;
    }
    if (slash && skillContext && event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing &&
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
      } else if (!event.repeat) pickSuggestion(suggestions[selected]!);
      return;
    }
    if (expanded && event.key === "Escape" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      setExpanded(false);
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
    const pasted=event.clipboardData.getData?.("text/plain")??"";
    if(!disabled&&!images.length&&!value&&pasted.length>=2000){
      event.preventDefault();attach(pasted+"\n");onChange(pasted+"\n");return;
    }
    if (images.length === 0 || disabled) return;
    event.preventDefault();
    for (const image of images) {
      savePastedImage(image, { chatOnly }).then(onAddContext).catch(error => window.alert("图片粘贴失败：" + (error instanceof Error ? error.message : String(error))));
    }
  }

  function handleDragEnter(event: DragEvent<HTMLFormElement>) {
    if (disabled) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  }

  function handleDragOver(event: DragEvent<HTMLFormElement>) {
    if (disabled) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  }

  function handleDragLeave(event: DragEvent<HTMLFormElement>) {
    if (disabled) return;
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  }

  function handleDrop(event: DragEvent<HTMLFormElement>) {
    if (disabled) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const dt = event.dataTransfer;
    if (!dt) return;
    const files = Array.from(dt.files ?? []);
    let handled = false;
    for (const file of files) {
      if (file.type.startsWith("image/")) {
        handled = true;
        savePastedImage(file, { chatOnly })
          .then(onAddContext)
          .catch(error => window.alert("图片添加失败：" + (error instanceof Error ? error.message : String(error))));
        continue;
      }
      const nativePath = (file as File & { path?: string }).path;
      if (!chatOnly && nativePath) {
        handled = true;
        onAddContext(nativePath);
      }
    }
    if (!handled && !chatOnly) {
      const uriList = dt.getData("text/uri-list");
      for (const line of uriList.split(/\r?\n/)) {
        const decoded = decodeDroppedFileUri(line);
        if (decoded) onAddContext(decoded);
      }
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

  const activeGhost = !disabled && !onStop && !value && ghostSuggestion?.trim() ? ghostSuggestion.trim() : "";

  return (
    <>
      <form
        ref={formRef}
        className="composer"
        data-expanded={expanded || undefined}
        data-dragging={dragging || undefined}
        onSubmit={handleSubmit}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {dragging && <div className="composer-drop-banner" aria-live="polite">松开以添加到上下文</div>}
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
        {prefix&&<details className="paste-preview"><summary>粘贴文本 · {prefix.length-1} 字符</summary>
          <button type="button" onClick={()=>attach("")}>展开编辑</button>
          <button type="button" onClick={()=>{onChange(value.slice(prefix.length));attach("")}}>移除</button><pre>{prefix}</pre></details>}
        {choosing&&schedule&&<div className="reading-bar"><input aria-label="发送时间" type="datetime-local" value={time} onChange={e=>setTime(e.target.value)}/>
          <button type="button" disabled={!canSubmit||!(Date.parse(time)>Date.now())} onClick={()=>{schedule(Date.parse(time));choose(false)}}>加入定时队列</button>
          <small>应用运行中按队列顺序发送</small></div>}
        <div className="composer-editor-wrap">
          {activeGhost && (
            <div className="composer-ghost" aria-hidden="true">
              <span className="composer-ghost-text">{activeGhost}</span>
              <kbd className="composer-ghost-tab">Tab</kbd>
            </div>
          )}
          <textarea
            ref={editor}
            aria-label="任务输入"
            data-has-ghost={activeGhost ? "true" : undefined}
            title={activeGhost ? `${activeGhost}（按 Tab 接受）` : onStop && steerEnabled ? "Enter 直接发送到当前运行中会话，⌘ / Ctrl + Enter 打断并发送" : onStop && queueEnabled ? "Enter 排队，⌘ / Ctrl + Enter 打断并发送" : onStop ? "Enter 打断当前回复并发送，Shift + Enter 换行" : "Enter 发送，Shift + Enter 换行"}
            placeholder={chatOnly ? "输入消息，也可以粘贴图片" : skillContext ? "描述任务，输入 / 搜索技能，或添加文件作为上下文" : "描述任务、提出问题，或添加文件作为上下文"}
            rows={1}
            disabled={disabled}
            value={value.slice(prefix.length)}
            aria-controls={suggestions.length ? "group-mentions" : undefined}
            aria-activedescendant={suggestions.length ? "member-option-" + selected : undefined}
            onBlur={() => setCaret(-1)}
            onSelect={e => setCaret(e.currentTarget.selectionStart+prefix.length)}
            onChange={event => {
              setCaret(event.target.selectionStart+prefix.length);
              setChoice(0);
              onChange(prefix+event.target.value);
            }}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
          />
        </div>
        {slash && skillContext && !suggestions.length && <div className="group-mentions" role="status"><small>{skills.status}</small></div>}
        {suggestions.length > 0 && <div className="group-mentions" role="listbox" id="group-mentions" aria-label={slash ? "技能" : members.length ? "群成员与文件" : "工作区文件"}>
          {suggestions.map((item, i) => <button key={item.id} type="button" tabIndex={-1}
            role="option" id={"member-option-" + i} aria-selected={i === selected}
            onMouseDown={e => e.preventDefault()} onClick={() => pickSuggestion(item)}>
            {item.kind === "skill" ? <>
              <strong>/{item.name}</strong><small className="skill-summary">{item.description}</small>
            </> : item.kind === "prompt" ? <>
              <strong>/{item.name}</strong><small className="skill-summary">模板 · {item.description}</small>
            </> : item.kind === "file" ? <>
              {item.path.endsWith("/")?<FolderIcon size={14}/>:<FileTypeIcon path={item.path} />}
              <strong>{fileNameFromPath(item.path)}</strong>
              <small className="file-mention-dir">{parentHint(item.path) || item.path}</small>
            </> : <>
              <BotAvatar name={item.name} emoji={item.emoji} />{item.name}
              <small>{item.lead ? "协调员" : "成员"}</small>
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
            <ModelMenu label={modelLabel} detail={modelDetail || modelLabel} runtime={runtime} choices={modelChoices} disabled={controlsLocked}
              onOpenDialog={onOpenModelSwitch} onDone={() => editor.current?.focus()} />
            {onEffortChange && (
              <EffortMenu value={effort} maxKey={effortMaxKey} disabled={controlsLocked}
                onChange={onEffortChange} onDone={() => editor.current?.focus()} />
            )}
            {!chatOnly && (
              <div className="permission-picker" ref={picker} onKeyDown={navigatePermissions}>
                <button
                  ref={trigger}
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={isPermissionMenuOpen}
                  aria-label={`权限模式 ${currentPermissionMode.label}`}
                  className="approval-mode" title={currentPermissionMode.label} data-mode={currentPermissionMode.value}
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
            {tokens>0&&<small className="token-guess" title="仅估算输入文本，不包含附件和历史消息">≈{tokens} tokens</small>}
            {schedule&&<button type="button" className="mini-control" title="定时发送" aria-label="定时发送" aria-pressed={choosing} onClick={()=>choose(!choosing)}>◷</button>}
            <button type="button" className="mini-control" title="语音输入" aria-label="语音输入" aria-pressed={listening} disabled={disabled} onClick={dictate}>
              <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="7" y="2" width="6" height="10" rx="3"/><path d="M4 9a6 6 0 0 0 12 0M10 15v4M7 19h6"/></svg>
            </button>
            {onStop && !disabled && (
              <span className="composer-hint">{steerEnabled ? "Enter 直接发送 · ⌘/Ctrl ↵ 打断" : queueEnabled ? "Enter 排队 · ⌘/Ctrl ↵ 打断" : "Enter 打断并发送"}</span>
            )}
            {contextButton}
            {contextButton && <span className="composer-sep" aria-hidden="true" />}
            <button
              type="button"
              className="composer-expand-btn"
              aria-pressed={expanded}
              aria-label={expanded ? "收起输入框" : "展开输入框"}
              title={expanded ? "收起输入框 (Esc)" : "展开大编辑框"}
              disabled={disabled}
              onClick={() => {
                setExpanded(value => !value);
                requestAnimationFrame(() => editor.current?.focus());
              }}
            >
              {expanded ? (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M6 10H2.5v3.5M6 10l-3.5 3.5M10 6h3.5V2.5M10 6l3.5-3.5" />
                </svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9" />
                </svg>
              )}
            </button>
            {contextIndicator}
            {onStop && queueEnabled && canSubmit && <button type="button" className="wb-launch interrupt-send" title="打断并发送 (⌘ / Ctrl + Enter)" aria-label="打断并发送" onClick={()=>onSubmit(true)}><span>打断并发送</span></button>}
            {onStop && (
              <button key="stop" type="button" className="composer-stop" aria-label={stopLabel} title={stopLabel} onClick={onStop}>
                <span aria-hidden="true" />
              </button>
            )}
            {(!onStop || canSubmit) && (
              <button key="send" type="submit" className="send-button" disabled={!canSubmit} aria-label={steerEnabled && onStop ? "直接发送" : queueEnabled && onStop ? "排队发送" : onStop ? "打断并发送" : "发送消息"} title={steerEnabled && onStop ? "直接发送到当前运行中会话 (Enter)" : queueEnabled && onStop ? "排队发送 (Enter)" : onStop ? "打断当前回复并发送 (Enter)" : "发送 (Enter)"}>
                {onStop && queueEnabled ? <span>{steerEnabled ? "追加" : "排队"}</span> : <ArrowUpIcon size={17} />}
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
