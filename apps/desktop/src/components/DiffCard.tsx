import type { ApprovalState, ChangedFile } from "../types/app";

type DiffCardProps = {
  approval: ApprovalState;
  changedFiles: ChangedFile[];
  expanded: boolean;
  onApprove: () => void;
  onRevert: () => void;
  onToggleExpanded: () => void;
};

export function DiffCard({
  approval,
  changedFiles,
  expanded,
  onApprove,
  onRevert,
  onToggleExpanded
}: DiffCardProps) {
  const visibleFiles = expanded ? changedFiles : changedFiles.slice(0, 3);
  const totals = changedFiles.reduce(
    (sum, file) => ({ plus: sum.plus + file.plus, minus: sum.minus + file.minus }),
    { plus: 0, minus: 0 }
  );
  const hiddenCount = Math.max(0, changedFiles.length - visibleFiles.length);

  return (
    <article className="diff-card">
      <header>
        <div className="diff-title">
          <span className="file-icon">⊞</span>
          <div>
            <strong>已编辑 {changedFiles.length} 个文件</strong>
            <small><span className="plus">+{totals.plus}</span> <span className="minus">-{totals.minus}</span></small>
          </div>
        </div>
        <div className="diff-actions">
          <button onClick={onRevert}>撤销 ↶</button>
          <button className="review" onClick={onApprove}>审核</button>
        </div>
      </header>

      <div className="file-list">
        {visibleFiles.map((file) => (
          <div className="file-row" key={file.path}>
            <span>{file.path}</span>
            <small><span className="plus">+{file.plus}</span> <span className="minus">-{file.minus}</span></small>
          </div>
        ))}
      </div>

      {changedFiles.length > 3 ? (
        hiddenCount > 0 ? (
          <button className="show-more" onClick={onToggleExpanded}>再显示 {hiddenCount} 个文件⌄</button>
        ) : (
          <button className="show-more" onClick={onToggleExpanded}>收起文件⌃</button>
        )
      ) : null}

      {approval !== "pending" ? (
        <div className={`approval-state ${approval}`}>
          {approval === "approved" ? "已标记为审核通过" : "已撤销这组变更"}
        </div>
      ) : null}
    </article>
  );
}
