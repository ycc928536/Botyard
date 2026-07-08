import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronDownIcon, ChevronRightIcon, FileIcon, FolderIcon, SaveIcon, XIcon } from "./Icons";

interface FileNode {
  name: string;
  isDir: boolean;
  size: number;
}

interface FileEditorPanelProps {
  cwd: string;
  onClose: () => void;
}

export function FileEditorPanel({ cwd, onClose }: FileEditorPanelProps) {
  const [tree, setTree] = useState<FileNode[]>([]);
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set([""]));
  const [currentFile, setCurrentFile] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState("");
  const [originalContent, setOriginalContent] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDir = useCallback(async (dirPath: string) => {
    try {
      const entries = await invoke<FileNode[]>("list_directory", { cwd, path: dirPath });
      return entries;
    } catch (err) {
      return [];
    }
  }, [cwd]);

  useEffect(() => {
    void loadDir("").then(setTree);
  }, [loadDir]);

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
    setLoading(true);
    setError(null);
    try {
      const content = await invoke<string>("read_file", { cwd, path: filePath });
      setCurrentFile(filePath);
      setFileContent(content);
      setOriginalContent(content);
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }

  async function handleSave() {
    if (!currentFile) return;
    setSaving(true);
    setError(null);
    try {
      await invoke("write_file", { cwd, path: currentFile, content: fileContent });
      setOriginalContent(fileContent);
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  }

  const isDirty = fileContent !== originalContent;

  return (
    <div className="file-editor-panel">
      <div className="file-editor-header">
        <span className="file-editor-title">文件编辑器</span>
        <button className="file-editor-close" onClick={onClose} title="关闭面板">
          <XIcon size={16} />
        </button>
      </div>

      <div className="file-editor-body">
        <div className="file-tree">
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
        </div>

        <div className="file-editor-main">
          {currentFile ? (
            <>
              <div className="file-editor-toolbar">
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
          <div key={nodePath}>
            <div
              className={`file-tree-item ${isActive ? "active" : ""}`}
              style={{ paddingLeft: `${8 + depth * 16}px` }}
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

  useEffect(() => {
    void loadDir(dirPath).then(setChildren);
  }, [loadDir, dirPath]);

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
