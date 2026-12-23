import type { ReactElement } from "react";

function extensionOf(path: string): string {
  const name = path.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1) : "";
}

/**
 * Compact 14x14 file-type icon rendered beside inline file references.
 */
export function FileTypeIcon({ path }: { path: string }): ReactElement {
  const ext = extensionOf(path);

  if (ext === "tsx" || ext === "jsx") {
    return (
      <svg className="file-ref-icon react" width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="2.1" fill="#38bdf8" />
        <ellipse cx="12" cy="12" rx="9.2" ry="3.7" stroke="#38bdf8" strokeWidth="1.5" />
        <ellipse cx="12" cy="12" rx="9.2" ry="3.7" stroke="#38bdf8" strokeWidth="1.5" transform="rotate(60 12 12)" />
        <ellipse cx="12" cy="12" rx="9.2" ry="3.7" stroke="#38bdf8" strokeWidth="1.5" transform="rotate(120 12 12)" />
      </svg>
    );
  }

  if (ext === "ts" || ext === "mts" || ext === "cts") {
    return (
      <svg className="file-ref-icon ts" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="1.5" y="1.5" width="13" height="13" rx="2.5" fill="#3178c6" />
        <path d="M4.2 6.8h4.2M6.3 6.8v4.8M11.8 7.5c-.5-.5-1.9-.6-2.2.3-.3.8.5 1.1 1.2 1.4.8.3 1.4.7 1.2 1.6-.2.9-1.8 1.1-2.6.4" stroke="#fff" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  if (ext === "js" || ext === "mjs" || ext === "cjs") {
    return (
      <svg className="file-ref-icon js" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="1.5" y="1.5" width="13" height="13" rx="2.5" fill="#eab308" />
        <path d="M6.8 6.4v4.1c0 .9-.5 1.3-1.2 1.3-.4 0-.7-.1-.9-.3M11.6 7.5c-.5-.5-1.8-.6-2.1.2-.3.8.4 1.1 1.1 1.4.8.3 1.4.7 1.2 1.6-.2.9-1.7 1.1-2.5.4" stroke="#1f2937" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  if (ext === "java" || ext === "kt" || ext === "kts") {
    return (
      <svg className="file-ref-icon java" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M4 6.5h6.5v3.2a2.8 2.8 0 0 1-2.8 2.8H6.8A2.8 2.8 0 0 1 4 9.7V6.5Z" stroke="#ea580c" strokeWidth="1.35" strokeLinejoin="round" />
        <path d="M10.5 7.4h1.3a1.2 1.2 0 0 1 0 2.4h-1.3M6 4.3c0-.8.8-.8.8-1.6M8.5 4.3c0-.8.8-.8.8-1.6M3.5 14h8" stroke="#ea580c" strokeWidth="1.25" strokeLinecap="round" />
      </svg>
    );
  }

  if (ext === "rs") {
    return (
      <svg className="file-ref-icon rust" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="5.2" stroke="#d97706" strokeWidth="1.4" />
        <circle cx="8" cy="8" r="1.8" fill="#d97706" />
        <path d="M8 1.5v1.4M8 13.1v1.4M1.5 8h1.4M13.1 8h1.4M3.4 3.4l1 1M11.6 11.6l1 1M12.6 3.4l-1 1M4.4 11.6l-1 1" stroke="#d97706" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
    );
  }

  if (ext === "py") {
    return (
      <svg className="file-ref-icon py" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M8 2.2c-2 0-2.8.7-2.8 2v1.6h3.2v.6H4.2c-1.2 0-2 .8-2 2.2s.8 2.2 2 2.2h1V9.3c0-1 .8-1.8 1.8-1.8h2.6c.9 0 1.6-.7 1.6-1.6V4.2c0-1.3-.9-2-3.2-2Z" fill="#3b82f6" />
        <path d="M8 13.8c2 0 2.8-.7 2.8-2v-1.6H7.6v-.6h4.2c1.2 0 2-.8 2-2.2s-.8-2.2-2-2.2h-1v1.5c0 1-.8 1.8-1.8 1.8H6.4c-.9 0-1.6.7-1.6 1.6v1.7c0 1.3.9 2 3.2 2Z" fill="#f59e0b" />
      </svg>
    );
  }

  if (ext === "css" || ext === "scss" || ext === "less") {
    return (
      <svg className="file-ref-icon css" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="2" y="2" width="12" height="12" rx="2.5" stroke="#0ea5e9" strokeWidth="1.35" />
        <path d="M5.5 6.2h5M5.5 8h4M5.5 9.8h5" stroke="#0ea5e9" strokeWidth="1.3" strokeLinecap="round" />
      </svg>
    );
  }

  if (ext === "json" || ext === "yaml" || ext === "yml" || ext === "toml" || ext === "xml") {
    return (
      <svg className="file-ref-icon data" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M5.8 3.2c-1 0-1.3.5-1.3 1.4v1.7c0 .8-.4 1.3-1 1.7.6.4 1 .9 1 1.7v1.7c0 .9.3 1.4 1.3 1.4M10.2 3.2c1 0 1.3.5 1.3 1.4v1.7c0 .8.4 1.3 1 1.7-.6.4-1 .9-1 1.7v1.7c0 .9-.3 1.4-1.3 1.4" stroke="#8b5cf6" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  if (ext === "sql") {
    return (
      <svg className="file-ref-icon sql" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <ellipse cx="8" cy="4.2" rx="4.6" ry="1.8" stroke="#10b981" strokeWidth="1.3" />
        <path d="M3.4 4.2v7.6c0 1 2.1 1.8 4.6 1.8s4.6-.8 4.6-1.8V4.2M3.4 8c0 1 2.1 1.8 4.6 1.8s4.6-.8 4.6-1.8" stroke="#10b981" strokeWidth="1.3" />
      </svg>
    );
  }

  if (ext === "vue") {
    return (
      <svg className="file-ref-icon vue" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M2 3.2h2.6L8 9.2l3.4-6H14l-6 10.2L2 3.2Z" fill="#10b981" />
        <path d="M4.6 3.2h2L8 5.8l1.4-2.6h2L8 9.2 4.6 3.2Z" fill="#334155" />
      </svg>
    );
  }

  return (
    <svg className="file-ref-icon default" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4 2.2h5.2L12.5 5.5v8.3H4V2.2Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      <path d="M9 2.2v3.5h3.5" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}
