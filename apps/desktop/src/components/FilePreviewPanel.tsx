import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { highlightCode } from "../utils/highlight";
import { openInEditor, type FileReference } from "../utils/openEditor";
import { FileTypeIcon } from "./FileTypeIcon";
import { XIcon } from "./Icons";
import "./filePreview.css";

const MAX_PREVIEW_HIGHLIGHT = 300_000;

interface FilePreviewPanelProps {
  cwd: string;
  fileRef: FileReference;
  onClose: () => void;
}

export function FilePreviewPanel({ cwd, fileRef, onClose }: FilePreviewPanelProps) {
  const [file, setFile] = useState<{ path: string; content: string }>();
  const [error, setError] = useState("");
  const targetRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let stale = false;
    setFile(undefined);
    setError("");
    const read = (path: string) => invoke<{ path: string; content: string }>("read_referenced_file", { cwd, path });
    (fileRef.knownPath ? read(fileRef.knownPath).catch(() => read(fileRef.path)) : read(fileRef.path))
      .then(result => { if (!stale) setFile(result); })
      .catch(reason => { if (!stale) setError(String(reason)); });
    return () => { stale = true; };
  }, [cwd, fileRef]);

  useEffect(() => {
    targetRef.current?.scrollIntoView?.({ block: "center" });
  }, [file, fileRef]);

  const code = useMemo(() => {
    const text = file?.content.replace(/\r\n/g, "\n").replace(/\n$/, "") ?? "";
    return {
      text,
      lineCount: text.split("\n").length,
      html: highlightCode(text, file?.path.split(".").pop(), MAX_PREVIEW_HIGHLIGHT)
    };
  }, [file]);

  const parts = (file?.path ?? fileRef.path).split("/").filter(Boolean);
  const target = fileRef.line && fileRef.line <= code.lineCount ? fileRef.line : undefined;

  return (
    <aside className="file-preview-panel" aria-label="文件预览">
      <header className="file-preview-header">
        <FileTypeIcon path={fileRef.path} />
        <div className="file-preview-crumbs" title={file?.path ?? fileRef.path}>
          <span className="file-preview-dirs">{parts.slice(0, -1).join("/")}{parts.length > 1 ? "/" : ""}</span>
          <span className="file-preview-name">{parts[parts.length - 1]}</span>
        </div>
        <button type="button" className="file-preview-open" onClick={() => {
          setError("");
          void openInEditor(cwd, { ...fileRef, path: file?.path ?? fileRef.path }).catch(reason => setError(String(reason)));
        }}>在 IDEA 中打开</button>
        <button type="button" className="file-preview-close" aria-label="关闭文件预览" onClick={onClose}>
          <XIcon size={16} />
        </button>
      </header>
      {error && <div className="file-preview-error" role="alert">{error}</div>}
      {file ? (
        <div className="file-preview-body">
          {target && <div className="file-preview-target" style={{ "--line": target - 1 } as React.CSSProperties} />}
          <pre className="file-preview-gutter" aria-hidden="true">
            {Array.from({ length: code.lineCount }, (_, index) => index + 1 === target
              ? <span key={index} ref={targetRef} aria-current="true">{index + 1}</span>
              : <span key={index}>{index + 1}</span>)}
          </pre>
          {code.html
            ? <pre className="file-preview-code"><code className="hljs" dangerouslySetInnerHTML={{ __html: code.html }} /></pre>
            : <pre className="file-preview-code"><code>{code.text}</code></pre>}
        </div>
      ) : !error ? <p className="file-preview-loading">读取中…</p> : null}
    </aside>
  );
}
