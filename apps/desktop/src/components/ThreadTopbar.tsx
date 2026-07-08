import { FileIcon, SparkleIcon } from "./Icons";

type ThreadTopbarProps = {
  isFileEditorOpen?: boolean;
  isRunning?: boolean;
  onCancelRun?: () => void;
  onToggleFileEditor?: () => void;
  title: string;
  workspaceName: string;
  mcpActivity?: Record<string, number>;
};

export function ThreadTopbar({
  isFileEditorOpen = false,
  isRunning = false,
  onCancelRun,
  onToggleFileEditor,
  title,
  workspaceName,
  mcpActivity
}: ThreadTopbarProps) {
  const activeMcpServers = mcpActivity
    ? Object.entries(mcpActivity).filter(([, count]) => count > 0)
    : [];
  return (
    <header className="thread-topbar">
      <div className="title-cluster">
        <span className="doc-icon"><SparkleIcon size={18} /></span>
        <div>
          <small>{workspaceName}</small>
          <strong>{title}</strong>
        </div>
      </div>
      <div className="thread-topbar-right">
        {activeMcpServers.length > 0 ? (
          <dl className="run-summary" aria-label="MCP 实时调用">
            <div>
              <dt>MCP</dt>
              <dd className="mcp-live">
                {activeMcpServers.map(([server, count]) => (
                  <span key={server} className="mcp-live-chip" title={`${server} · 本次调用 ${count} 次`}>
                    {server}<em>{count}</em>
                  </span>
                ))}
              </dd>
            </div>
          </dl>
        ) : null}
        {onToggleFileEditor ? (
          <button
            className={`file-editor-toggle ${isFileEditorOpen ? "active" : ""}`}
            type="button"
            onClick={onToggleFileEditor}
            title="文件编辑器"
          >
            <FileIcon size={16} />
          </button>
        ) : null}
        {isRunning ? (
          <button className="stop-run-button" type="button" onClick={onCancelRun}>
            停止运行
          </button>
        ) : null}
      </div>
    </header>
  );
}
