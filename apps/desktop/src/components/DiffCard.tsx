import type { ApprovalState, ChangedFile, GitFilePatch } from "../types/app";
import { parseUnifiedDiff } from "../utils/diffParser";
import { FileDiffIcon, UndoIcon, CheckIcon, RefreshIcon } from "./Icons";

type DiffCardProps = {
  checkpoint?: boolean;
  /** The list covers the whole task (its own worktree), not just the latest turn. */
  cumulative?: boolean;
  approval: ApprovalState;
  changedFiles: ChangedFile[];
  expanded: boolean;
  selectedPatch?: GitFilePatch;
  selectedPatchError?: string;
  selectedPatchPath?: string;
  onReview: () => void;
  revertDisabled?: boolean;
  onSelectFile: (file: ChangedFile) => void;
  onClosePatch?: () => void;
  onRevert: () => void;
  onRevertFile?: (file: ChangedFile) => void;
  onRefresh?: () => void;
  onToggleExpanded: () => void;
};

export function DiffCard({
  checkpoint,
  cumulative = false,
  approval,
  changedFiles,
  expanded,
  selectedPatch,
  selectedPatchError,
  selectedPatchPath,
  onReview,
  revertDisabled = false,
  onSelectFile,
  onClosePatch,
  onRevert,
  onRevertFile,
  onRefresh,
  onToggleExpanded
}: DiffCardProps) {
  const visibleFiles = expanded ? changedFiles : changedFiles.slice(0, 3);
  const totals = changedFiles.reduce(
    (sum, file) => ({ plus: sum.plus + file.plus, minus: sum.minus + file.minus }),
    { plus: 0, minus: 0 }
  );
  const hiddenCount = Math.max(0, changedFiles.length - visibleFiles.length);
  const selectedIndex = selectedPatchPath ? changedFiles.findIndex((file) => file.path === selectedPatchPath) : -1;
  const revertTitle = revertDisabled
    ? "仅独立任务工作树支持一键撤销，避免误删主目录未提交改动"
    : checkpoint
      ? "恢复至本轮开始前的状态"
      : "恢复这些文件到 HEAD，会丢弃已暂存和未暂存改动";

  function handleSelect(file: ChangedFile) {
    if (selectedPatchPath === file.path && onClosePatch) {
      onClosePatch();
      return;
    }
    onSelectFile(file);
  }

  return (
    <article className="diff-card">
      <header>
        <div className="diff-title">
          <span className="file-icon"><FileDiffIcon size={18} /></span>
          <div>
            <strong>{cumulative ? "本任务共改动" : "本轮改动"} {changedFiles.length} 个文件</strong>
            {changedFiles.some((file) => file.status !== "untracked") ? (
              <small title={cumulative ? undefined : "相对上次提交，可能包含本轮之前的改动"}>
                <span className="plus">+{totals.plus}</span> <span className="minus">-{totals.minus}</span>
              </small>
            ) : null}
          </div>
        </div>
        <div className="diff-actions">
          {onRefresh ? (
            <button
              type="button"
              className="diff-refresh"
              aria-label="刷新改动"
              title="重新读取当前 Git 变更"
              onClick={onRefresh}
            >
              <RefreshIcon size={14} />
            </button>
          ) : null}
          <button
            type="button"
            onClick={onRevert}
            disabled={revertDisabled}
            title={revertTitle}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
              <UndoIcon size={14} />
              {checkpoint ? "回退本轮" : "撤销"}
            </span>
          </button>
          <button
            type="button"
            className="mark-reviewed"
            onClick={onReview}
            disabled={approval === "approved"}
            title="标记为「已审阅」，仅更新本地标注，不会批准工具执行，也不会修改仓库"
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
              <CheckIcon size={14} />
              标记已审阅
            </span>
          </button>
        </div>
      </header>

      <div className="file-list">
        {visibleFiles.map((file) => (
          <div className={`file-row ${selectedPatchPath === file.path ? "selected" : ""}`} key={file.path}>
            <button
              className="file-path-button"
              type="button"
              aria-pressed={selectedPatchPath === file.path}
              aria-label={`查看 ${file.path} 的 patch`}
              onClick={() => handleSelect(file)}
            >
              <span className="file-path-text" title={file.path}>{file.path}</span>
              {file.status ? <em className="file-status">{changedFileStatusLabel(file.status)}</em> : null}
            </button>
            <div className="file-row-meta">
              {/* Git has no line counts for a file it does not track yet. */}
              {file.status !== "untracked" ? <small><span className="plus">+{file.plus}</span> <span className="minus">-{file.minus}</span></small> : null}
              {onRevertFile ? (
                <button
                  type="button"
                  className="file-revert-btn"
                  aria-label={`撤销 ${file.path}`}
                  disabled={revertDisabled}
                  title={revertDisabled ? revertTitle : `仅撤销 ${file.path} 的变更`}
                  onClick={() => onRevertFile(file)}
                >
                  撤销
                </button>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      {selectedPatchPath ? (
        <section className="patch-viewer" aria-label={`${selectedPatchPath} patch`}>
          <header className="patch-viewer-header">
            <strong title={selectedPatchPath}>{selectedPatchPath}</strong>
            <div className="patch-viewer-controls">
              {changedFiles.length > 1 && selectedIndex >= 0 ? (
                <>
                  <button
                    type="button"
                    aria-label="上一个文件"
                    disabled={selectedIndex <= 0}
                    onClick={() => onSelectFile(changedFiles[selectedIndex - 1])}
                  >
                    ↑
                  </button>
                  <span className="patch-viewer-index">{selectedIndex + 1}/{changedFiles.length}</span>
                  <button
                    type="button"
                    aria-label="下一个文件"
                    disabled={selectedIndex >= changedFiles.length - 1}
                    onClick={() => onSelectFile(changedFiles[selectedIndex + 1])}
                  >
                    ↓
                  </button>
                </>
              ) : null}
              {onClosePatch ? (
                <button
                  type="button"
                  aria-label="关闭 patch 预览"
                  onClick={onClosePatch}
                >
                  收起
                </button>
              ) : null}
            </div>
          </header>
          {selectedPatchError ? (
            <p>{selectedPatchError}</p>
          ) : (
            selectedPatch ? (
              selectedPatch.sections.map((section) => {
                const parsedLines = parseUnifiedDiff(section.patch);
                const hasDiffSyntax = parsedLines.some((line) => line.kind === "hunk" || line.kind === "add" || line.kind === "del");
                return (
                  <div className="patch-section" key={section.title}>
                    <h4>{section.title}</h4>
                    {hasDiffSyntax ? (
                      <div className="diff-code" role="region" aria-label={section.title}>
                        {parsedLines.map((line, index) => (
                          <div className={`diff-line diff-line-${line.kind}`} key={index}>
                            <span className="diff-ln" aria-hidden="true">{line.oldLine ?? ""}</span>
                            <span className="diff-ln" aria-hidden="true">{line.newLine ?? ""}</span>
                            <span className="diff-marker" aria-hidden="true">{line.kind === "hunk" ? "" : line.marker}</span>
                            <span className="diff-text">{line.text}</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <pre>{section.patch}</pre>
                    )}
                  </div>
                );
              })
            ) : (
              <pre>正在读取 patch...</pre>
            )
          )}
        </section>
      ) : null}

      {changedFiles.length > 3 ? (
        hiddenCount > 0 ? (
          <button type="button" className="show-more" onClick={onToggleExpanded}>再显示 {hiddenCount} 个文件⌄</button>
        ) : (
          <button type="button" className="show-more" onClick={onToggleExpanded}>收起文件⌃</button>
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
