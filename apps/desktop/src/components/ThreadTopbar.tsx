import { ChatTitle } from "./ChatTitle";
import { ActivityIcon, FileIcon, SparkleIcon } from "./Icons";
import { getStatusLabel } from "../utils/misc";

type ThreadTopbarProps = {
  isFileEditorOpen?: boolean;
  isRunDetailsOpen?: boolean;
  onToggleRunDetails?: () => void;
  onToggleFileEditor?: () => void;
  status?: "idle" | "queued" | "running" | "complete" | "error" | "cancelled";
  activity?: React.ReactNode;
  controls?: React.ReactNode;
  titleSuffix?: React.ReactNode;
  onRename?: (title: string) => void;
  title: string;
  workspaceName: string;
  workingDirectory?: string;
  mcpActivity?: Record<string, number>;
};

export function ThreadTopbar({
  isFileEditorOpen = false,
  isRunDetailsOpen = false,
  onToggleRunDetails,
  onToggleFileEditor,
  status = "idle",
  activity, controls,
  titleSuffix,
  onRename,
  title,
  workspaceName,
  workingDirectory,
  mcpActivity
}: ThreadTopbarProps) {
  const activeMcpServers = mcpActivity
    ? Object.entries(mcpActivity).filter(([, count]) => count > 0)
    : [];
  return (
    <header title={workingDirectory} className="thread-topbar" data-status={status}>
      <div className="title-cluster">
        {controls}
        <span className="doc-icon"><SparkleIcon size={18} /></span>
        {onRename ? <ChatTitle title={title} workspace={workspaceName} onRename={onRename} /> :
          <div><small>{workspaceName}</small><strong>{title}</strong></div>}
        {titleSuffix}
      </div>
      <div className="thread-topbar-right">
        {activity ?? (status !== "idle" && <dl className="run-summary" aria-label="运行摘要">
          <div><dt>状态</dt><dd>{getStatusLabel(status)}</dd></div>
        </dl>)}
        {activeMcpServers.length > 0 ? (
          <dl className="run-summary mcp-live-summary" aria-label="MCP 实时调用">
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
            aria-pressed={isFileEditorOpen}
            className={`file-editor-toggle ${isFileEditorOpen ? "active" : ""}`}
            type="button"
            onClick={onToggleFileEditor}
            title="文件编辑器"
          >
            <FileIcon size={16} />
          </button>
        ) : null}
        {onToggleRunDetails ? (
          <button
            aria-label="运行详情"
            aria-pressed={isRunDetailsOpen}
            className={`run-details-toggle ${isRunDetailsOpen ? "active" : ""}`}
            type="button"
            onClick={onToggleRunDetails}
            title="运行详情"
          >
            <ActivityIcon size={16} />
          </button>
        ) : null}
      </div>
    </header>
  );
}
