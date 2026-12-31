import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { confirmAction } from "../utils/confirm";
import { isTauriRuntime } from "../utils/botStore";
import { ChevronDownIcon, ChevronRightIcon, FileIcon, FolderIcon, SaveIcon, XIcon } from "./Icons";

interface FileNode {
  name: string;
  isDir: boolean;
  size: number;
}

interface FileEditorPanelProps {
  cwd: string;
  onClose?: () => void;
  onDirtyChange(dirty: boolean): void;
}

export function FileEditorPanel({ cwd, onClose, onDirtyChange }: FileEditorPanelProps) {
  const [treeOpen, setTreeOpen] = useState(false);
  const [tree, setTree] = useState<FileNode[]>([]);
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set([""]));
  const [currentFile, setCurrentFile] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState("");
  const [originalContent, setOriginalContent] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [treeError, setTreeError] = useState<string | null>(null);
  /** Only the latest open request may fill the editor. */
  const openRequest = useRef(0);
  /** The open request whose file is in the editor, so a late save cannot touch another file. */
  const shown = useRef(0);

  const loadDir = useCallback(
    (dirPath: string) => invoke<FileNode[]>("list_directory", { cwd, path: dirPath }),
    [cwd]
  );

  const loadRoot = useCallback(() => {
    setTreeError(null);
    loadDir("").then(setTree, (err: unknown) => setTreeError(err instanceof TypeError && !isTauriRuntime()
      ? "请在 Botyard 桌面端浏览项目文件。"
      : String(err)));
  }, [loadDir]);

  useEffect(loadRoot, [loadRoot]);

  async function toggleDir(dirPath: string) {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) {
        next.delete(dirPath);
      } else {
        next.add(dirPath);
      }
      return next;
    });
  }

  async function openFile(filePath: string) {
    if (filePath === currentFile) return;
    if (isDirty && !(await confirmAction("文件有未保存的修改，放弃吗？"))) return;
    const request = ++openRequest.current;
    setLoading(true);
    setError(null);
    try {
      const content = await invoke<string>("read_file", { cwd, path: filePath });
      if (request !== openRequest.current) return;
      shown.current = request;
      setTreeOpen(false);
      setCurrentFile(filePath);
      setFileContent(content);
      setOriginalContent(content);
    } catch (err) {
      if (request === openRequest.current) setError(String(err));
    } finally {
      if (request === openRequest.current) setLoading(false);
    }
  }

  async function handleSave() {
    if (!currentFile || saving) return;
    const target = shown.current;
    setSaving(true);
    setError(null);
    try {
      await invoke("write_file", { cwd, path: currentFile, content: fileContent });
      if (target === shown.current) setOriginalContent(fileContent);
    } catch (err) {
      setError(target === shown.current ? String(err) : `保存 ${currentFile} 失败：${String(err)}`);
    } finally {
      setSaving(false);
    }
  }

  const isDirty = fileContent !== originalContent;
  useEffect(() => onDirtyChange(isDirty), [isDirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  function handleShortcut(event: KeyboardEvent) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (isDirty) void handleSave();
    }
  }

  return (
    <div className="file-editor-panel" onKeyDown={handleShortcut}>
      {onClose && <div className="file-editor-header">
        <span className="file-editor-title">文件编辑器</span>
        <button type="button" className="file-editor-close" onClick={onClose} title="关闭文件编辑器" aria-label="关闭文件编辑器">
          <XIcon size={16} />
        </button>
      </div>}

      <div className="file-editor-body" data-file={!!currentFile} data-tree={treeOpen}>
        <div className="file-tree" role="tree" aria-label="项目文件" onKeyDown={moveInTree}>
          {treeError ? <TreeError message={treeError} onRetry={loadRoot} depth={0} /> : (
            <FileTree
              basePath=""
              nodes={tree}
              expandedDirs={expandedDirs}
              currentFile={currentFile}
              onToggleDir={toggleDir}
              onOpenFile={openFile}
              loadDir={loadDir}
              depth={0}
            />
          )}
        </div>

        <div className="file-editor-main">
          {currentFile ? (
            <>
              <div className="file-editor-toolbar">
                <button type="button" className="file-tree-toggle" aria-label="切换文件树" aria-expanded={treeOpen}
                  onClick={() => setTreeOpen(value => !value)}><FolderIcon size={16} /></button>
                <span className="file-editor-path" title={currentFile}>{currentFile}</span>
                {isDirty && <span className="file-editor-dirty">未保存</span>}
                <button
                  className="file-editor-save"
                  disabled={!isDirty || saving}
                  onClick={handleSave}
                >
                  <SaveIcon size={14} />
                  {saving ? "保存中…" : "保存"}
                </button>
              </div>
              <textarea
                className="file-editor-textarea"
                aria-label="文件内容"
                value={fileContent}
                onChange={(e) => setFileContent(e.target.value)}
                spellCheck={false}
                disabled={loading}
              />
            </>
          ) : (
            <div className="file-editor-empty">
              <FileIcon size={48} />
              <p>选择左侧文件进行编辑</p>
              <p className="file-editor-hint">Agent 可以自动修改文件，你也可以在这里手动编辑</p>
            </div>
          )}
          {error && <div className="file-editor-error">{error}</div>}
        </div>
      </div>
    </div>
  );
}

function TreeError({ message, onRetry, depth }: { message: string; onRetry: () => void; depth: number }) {
  return (
    <div className="file-tree-error" role="alert" style={{ paddingLeft: `${8 + depth * 16}px` }}>
      <span>读取失败：{message}</span>
      <button type="button" onClick={onRetry}>重试</button>
    </div>
  );
}

/** Arrow keys and Enter, following the usual tree pattern. */
function moveInTree(event: KeyboardEvent<HTMLDivElement>) {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="treeitem"]')];
  const current = items.indexOf(event.target as HTMLElement);
  const item = items[current];
  if (!item) return;
  const level = Number(item.getAttribute("aria-level"));
  const expanded = item.getAttribute("aria-expanded");
  let next: HTMLElement | undefined;
  if (event.key === "ArrowDown") next = items[current + 1];
  else if (event.key === "ArrowUp") next = items[current - 1];
  else if (event.key === "Enter") item.click();
  else if (event.key === "ArrowRight") {
    if (expanded === "false") item.click();
    else if (expanded === "true" && Number(items[current + 1]?.getAttribute("aria-level")) > level) next = items[current + 1];
  } else if (event.key === "ArrowLeft") {
    if (expanded === "true") item.click();
    else next = items.slice(0, current).reverse().find((other) => Number(other.getAttribute("aria-level")) < level);
  } else return;
  event.preventDefault();
  next?.focus();
}

function FileTree({
  basePath,
  nodes,
  expandedDirs,
  currentFile,
  onToggleDir,
  onOpenFile,
  loadDir,
  depth
}: {
  basePath: string;
  nodes: FileNode[];
  expandedDirs: Set<string>;
  currentFile: string | null;
  onToggleDir: (path: string) => void;
  onOpenFile: (path: string) => void;
  loadDir: (path: string) => Promise<FileNode[]>;
  depth: number;
}) {
  return (
    <>
      {nodes.map((node) => {
        const nodePath = basePath ? `${basePath}/${node.name}` : node.name;
        const isExpanded = expandedDirs.has(nodePath);
        const isActive = currentFile === nodePath;

        return (
          <div key={nodePath} role="none">
            <div
              role="treeitem"
              aria-label={node.name}
              aria-level={depth + 1}
              aria-expanded={node.isDir ? isExpanded : undefined}
              aria-selected={isActive}
              tabIndex={isActive || (!currentFile && depth === 0 && node === nodes[0]) ? 0 : -1}
              className={`file-tree-item ${isActive ? "active" : ""}`}
              style={{ paddingLeft: `${8 + depth * 16}px` }}
              data-dir={node.isDir || undefined}
              data-reveal-file={node.isDir ? undefined : nodePath}
              onClick={() => node.isDir ? onToggleDir(nodePath) : onOpenFile(nodePath)}
            >
              {node.isDir ? (
                <>
                  {isExpanded ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} />}
                  <FolderIcon size={14} />
                </>
              ) : (
                <>
                  <span style={{ width: 14 }} />
                  <FileIcon size={14} />
                </>
              )}
              <span className="file-tree-name">{node.name}</span>
            </div>
            {node.isDir && isExpanded && (
              <FileTreeLazy
                dirPath={nodePath}
                expandedDirs={expandedDirs}
                currentFile={currentFile}
                onToggleDir={onToggleDir}
                onOpenFile={onOpenFile}
                loadDir={loadDir}
                depth={depth + 1}
              />
            )}
          </div>
        );
      })}
    </>
  );
}

function FileTreeLazy({
  dirPath,
  expandedDirs,
  currentFile,
  onToggleDir,
  onOpenFile,
  loadDir,
  depth
}: {
  dirPath: string;
  expandedDirs: Set<string>;
  currentFile: string | null;
  onToggleDir: (path: string) => void;
  onOpenFile: (path: string) => void;
  loadDir: (path: string) => Promise<FileNode[]>;
  depth: number;
}) {
  const [children, setChildren] = useState<FileNode[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    loadDir(dirPath).then(setChildren, (err: unknown) => setError(String(err)));
  }, [loadDir, dirPath]);

  useEffect(load, [load]);

  if (error) return <TreeError message={error} onRetry={load} depth={depth} />;
  if (!children) return <div style={{ paddingLeft: `${8 + depth * 16}px` }}>加载中…</div>;

  return (
    <FileTree
      basePath={dirPath}
      nodes={children}
      expandedDirs={expandedDirs}
      currentFile={currentFile}
      onToggleDir={onToggleDir}
      onOpenFile={onOpenFile}
      loadDir={loadDir}
      depth={depth}
    />
  );
}
