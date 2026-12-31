import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { highlightCode } from "../utils/highlight";
import { isTauriRuntime } from "../utils/botStore";
import { openInEditor, type FileReference } from "../utils/openEditor";
import { editorOpenButtonLabel } from "../utils/toolPreferences";
import { FileTypeIcon } from "./FileTypeIcon";
import { XIcon } from "./Icons";
import { MarkdownContent } from "./TranscriptMessage";
import "./filePreview.css";

const MAX_PREVIEW_HIGHLIGHT = 300_000;

type RichPreviewKind = "html" | "markdown" | "svg" | null;

export function detectRichPreviewKind(path: string): RichPreviewKind {
  const ext = path.split(".").pop()?.toLowerCase();
  if (ext === "html" || ext === "htm") return "html";
  if (ext === "md" || ext === "mdx" || ext === "markdown") return "markdown";
  if (ext === "svg") return "svg";
  return null;
}

interface FilePreviewPanelProps {
  cwd: string;
  fileRef: FileReference;
  onClose?: () => void;
  onOpenFile?: (ref: FileReference) => void;
  onQuoteFile?: (path: string) => void;
}

export function FilePreviewPanel({ cwd, fileRef, onClose, onOpenFile, onQuoteFile }: FilePreviewPanelProps) {
  const [file, setFile] = useState<{ path: string; content: string }>();
  const [error, setError] = useState("");
  const [viewMode, setViewMode] = useState<"preview" | "source">(() =>
    detectRichPreviewKind(fileRef.path) && !fileRef.line ? "preview" : "source"
  );
  const targetRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let stale = false;
    setFile(undefined);
    setError("");
    setViewMode(detectRichPreviewKind(fileRef.path) && !fileRef.line ? "preview" : "source");
    const read = (path: string) => invoke<{ path: string; content: string }>("read_referenced_file", { cwd, path });
    (fileRef.knownPath ? read(fileRef.knownPath).catch(() => read(fileRef.path)) : read(fileRef.path))
      .then(result => {
        if (stale) return;
        setFile(result);
        setViewMode(detectRichPreviewKind(result.path) && !fileRef.line ? "preview" : "source");
      })
      .catch(reason => {
        if (!stale) setError(reason instanceof TypeError && !isTauriRuntime()
          ? "请在 Botyard 桌面端预览本地文件。"
          : String(reason));
      });
    return () => { stale = true; };
  }, [cwd, fileRef]);

  useEffect(() => {
    if (viewMode === "source") {
      targetRef.current?.scrollIntoView?.({ block: "center" });
    }
  }, [file, fileRef, viewMode]);

  const richKind = detectRichPreviewKind(file?.path ?? fileRef.path);
  const effectiveMode = richKind ? viewMode : "source";

  const code = useMemo(() => {
    const text = file?.content.replace(/\r\n/g, "\n").replace(/\n$/, "") ?? "";
    const highlighted = highlightCode(text, file?.path.split(".").pop(), MAX_PREVIEW_HIGHLIGHT);
    return {
      text,
      lineCount: text.split("\n").length,
      // Kept as one object: React rewrites innerHTML, and drops any text selection, whenever it changes.
      html: highlighted ? { __html: highlighted } : undefined
    };
  }, [file]);

  const htmlPreviewSrc = useMemo(() => {
    if (!file || richKind !== "html") return undefined;
    return `data:text/html;charset=utf-8,${encodeURIComponent(file.content)}`;
  }, [file, richKind]);

  const svgPreviewSrc = useMemo(() => {
    if (!file || richKind !== "svg") return undefined;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(file.content)}`;
  }, [file, richKind]);

  const parts = (file?.path ?? fileRef.path).split("/").filter(Boolean);
  const fileName = parts[parts.length - 1] ?? fileRef.path;
  const target = fileRef.line && fileRef.line <= code.lineCount ? fileRef.line : undefined;

  return (
    <aside className="file-preview-panel" aria-label="文件预览">
      <header className="file-preview-header">
        <FileTypeIcon path={file?.path ?? fileRef.path} />
        <div className="file-preview-crumbs" data-reveal-file={file?.path ?? fileRef.path} title={file?.path ?? fileRef.path}>
          <span className="file-preview-dirs">{parts.slice(0, -1).join("/")}{parts.length > 1 ? "/" : ""}</span>
          <span className="file-preview-name">{fileName}</span>
        </div>
        {richKind && (
          <div className="file-preview-mode-toggle" role="group" aria-label="预览模式">
            <button
              type="button"
              aria-pressed={effectiveMode === "preview"}
              onClick={() => setViewMode("preview")}
            >
              预览
            </button>
            <button
              type="button"
              aria-pressed={effectiveMode === "source"}
              onClick={() => setViewMode("source")}
            >
              源码
            </button>
          </div>
        )}
        {onQuoteFile && (
          <button
            type="button"
            className="file-preview-quote"
            title="引用该文件到输入框"
            onClick={() => onQuoteFile(file?.path ?? fileRef.path)}
          >
            引用
          </button>
        )}
        <button type="button" className="file-preview-open" onClick={() => {
          setError("");
          void openInEditor(cwd, { ...fileRef, path: file?.path ?? fileRef.path }).catch(reason => setError(String(reason)));
        }}>{editorOpenButtonLabel()}</button>
        {onClose && <button type="button" className="file-preview-close" aria-label="关闭文件预览" onClick={onClose}>
          <XIcon size={16} />
        </button>}
      </header>
      {error && <div className="file-preview-error" role="alert">{error}</div>}
      {file ? (
        effectiveMode === "preview" && richKind === "html" ? (
          <div className="file-preview-rich file-preview-html-wrap">
            <iframe
              className="file-preview-iframe"
              title={`HTML 实时预览 · ${fileName}`}
              sandbox="allow-scripts"
              src={htmlPreviewSrc}
            />
          </div>
        ) : effectiveMode === "preview" && richKind === "markdown" ? (
          <div className="file-preview-rich file-preview-markdown">
            <MarkdownContent text={file.content} onOpenFile={onOpenFile} />
          </div>
        ) : effectiveMode === "preview" && richKind === "svg" ? (
          <div className="file-preview-rich file-preview-svg-stage">
            <img className="file-preview-svg" alt={fileName} src={svgPreviewSrc} />
          </div>
        ) : (
          <div className="file-preview-body">
            {target && <div className="file-preview-target" style={{ "--line": target - 1 } as React.CSSProperties} />}
            <pre className="file-preview-gutter" aria-hidden="true">
              {Array.from({ length: code.lineCount }, (_, index) => index + 1 === target
                ? <span key={index} ref={targetRef} aria-current="true">{index + 1}</span>
                : <span key={index}>{index + 1}</span>)}
            </pre>
            {code.html
              ? <pre className="file-preview-code"><code className="hljs" dangerouslySetInnerHTML={code.html} /></pre>
              : <pre className="file-preview-code"><code>{code.text}</code></pre>}
          </div>
        )
      ) : !error ? <p className="file-preview-loading">读取中…</p> : null}
    </aside>
  );
}
