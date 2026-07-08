import type { ApprovalState, ChangedFile, GitFilePatch } from "../types/app";
import { FileDiffIcon, UndoIcon, CheckIcon } from "./Icons";

type DiffCardProps = {
  approval: ApprovalState;
  changedFiles: ChangedFile[];
  expanded: boolean;
  selectedPatch?: GitFilePatch;
  selectedPatchError?: string;
  selectedPatchPath?: string;
  onApprove: () => void;
  onSelectFile: (file: ChangedFile) => void;
  onRevert: () => void;
  onToggleExpanded: () => void;
};

export function DiffCard({
  approval,
  changedFiles,
  expanded,
  selectedPatch,
  selectedPatchError,
  selectedPatchPath,
  onApprove,
  onSelectFile,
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
          <span className="file-icon"><FileDiffIcon size={18} /></span>
          <div>
            <strong>已编辑 {changedFiles.length} 个文件</strong>
            <small><span className="plus">+{totals.plus}</span> <span className="minus">-{totals.minus}</span></small>
          </div>
        </div>
        <div className="diff-actions">
          <button onClick={onRevert}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
              <UndoIcon size={14} />
              撤销
            </span>
          </button>
          <button className="review" onClick={onApprove}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
              <CheckIcon size={14} />
              审核
            </span>
          </button>
        </div>
      </header>

      <div className="file-list">
        {visibleFiles.map((file) => (
          <div className="file-row" key={file.path}>
            <button
              className="file-path-button"
              type="button"
              aria-pressed={selectedPatchPath === file.path}
              aria-label={`查看 ${file.path} 的 patch`}
              onClick={() => onSelectFile(file)}
            >
              {file.path}
              {file.status ? <em className="file-status">{changedFileStatusLabel(file.status)}</em> : null}
            </button>
            <small><span className="plus">+{file.plus}</span> <span className="minus">-{file.minus}</span></small>
          </div>
        ))}
      </div>

      {selectedPatchPath ? (
        <section className="patch-viewer" aria-label={`${selectedPatchPath} patch`}>
          <header>
            <strong>{selectedPatchPath}</strong>
          </header>
          {selectedPatchError ? (
            <p>{selectedPatchError}</p>
          ) : (
            selectedPatch ? (
              selectedPatch.sections.map((section) => (
                <div className="patch-section" key={section.title}>
                  <h4>{section.title}</h4>
                  <pre>{section.patch}</pre>
                </div>
              ))
            ) : (
              <pre>正在读取 patch...</pre>
            )
          )}
        </section>
      ) : null}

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

function changedFileStatusLabel(status: NonNullable<ChangedFile["status"]>): string {
  switch (status) {
    case "mixed":
      return "已暂存+未暂存";
    case "staged":
      return "已暂存";
    case "untracked":
      return "未跟踪";
    case "unstaged":
      return "未暂存";
  }
}
