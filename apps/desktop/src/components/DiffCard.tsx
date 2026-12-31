import {confirmAction} from "../utils/confirm";
import {invoke} from "@tauri-apps/api/core";
import { memo, useMemo, useState } from "react";
import type { ApprovalState, ChangedFile, GitFilePatch } from "../types/app";
import { parseUnifiedDiff, type DiffLine } from "../utils/diffParser";
import { highlightCode } from "../utils/highlight";
import { fileNameFromPath } from "../utils/misc";
import { FileTypeIcon } from "./FileTypeIcon";
import { ChevronDownIcon, ChevronRightIcon, UndoIcon, CheckIcon, RefreshIcon } from "./Icons";
import "./diffCard.css";

type DiffCardProps = {
  reviewCwd?: string;
  docked?: boolean;
  branch?: string;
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
  onDock?: () => void;
  revertDisabled?: boolean;
  onSelectFile: (file: ChangedFile) => void;
  onClosePatch?: () => void;
  onRevert: () => void;
  onRevertFile?: (file: ChangedFile) => void;
  onRefresh?: () => void;
  onCommit?: (message: string) => Promise<void>;
  onMergeWorktree?: (cleanup: boolean) => Promise<void>;
  onCleanupWorktree?: () => Promise<void>;
  onToggleExpanded: () => void;
};

const statusLabels = { mixed: "已暂存+未暂存", staged: "已暂存", untracked: "未跟踪", unstaged: "未暂存" };

function Delta({ file }: { file: Pick<ChangedFile, "plus" | "minus" | "status"> }) {
  // Git has no line counts for files it doesn't track.
  if (file.status === "untracked") return null;
  return <small className="diff-delta"><span className="plus">+{file.plus}</span> <span className="minus">-{file.minus}</span></small>;
}

type SummaryProps = {
  files: ChangedFile[];
  selectedPath?: string;
  onSelectFile: (file: ChangedFile) => void;
};

// Include hidden files so the labels stay stable when the list expands.
function summaryNames(files: ChangedFile[]) {
  const counts = new Map<string, number>();
  const paths = files.map(({ path }) => {
    const parts = path.split(/[\\/]/);
    const name = parts.at(-1)!;
    const withParent = parts.slice(-2).join("/");
    counts.set(name, (counts.get(name) ?? 0) + 1);
    if (withParent !== name) counts.set(withParent, (counts.get(withParent) ?? 0) + 1);
    return { path, name, withParent };
  });
  return new Map(paths.map(({ path, name, withParent }) => [
    path, counts.get(name) === 1 ? name : counts.get(withParent) === 1 ? withParent : path
  ]));
}

/** The transcript keeps file shortcuts when the full review moves into the side pane. */
export function DiffSummary(props: SummaryProps) {
  const [expanded, setExpanded] = useState(false);
  return <div className="diff-summary">
    <DiffFiles {...props} summary expanded={expanded} onToggleExpanded={() => setExpanded(value => !value)} />
  </div>;
}

function DiffFiles({ files, selectedPath, onSelectFile, expanded, onToggleExpanded, summary, onRevertFile,
  revertDisabled, revertTitle }: SummaryProps & Pick<DiffCardProps, "expanded" | "onRevertFile" | "revertDisabled"> & {
    onToggleExpanded?: () => void;
    summary?: boolean;
    revertTitle?: string;
  }) {
  const visible = expanded ? files : files.slice(0, 3);
  // Navigating in the side pane can select a file beyond the first three rows.
  if (!expanded && files.length > 3 && selectedPath) {
    const current = files.find(file => file.path === selectedPath);
    if (current && !visible.includes(current)) visible[2] = current;
  }
  const names = useMemo(() => summary ? summaryNames(files) : undefined, [summary, files]);
  return <div className="diff-items">
    {visible.map(file => {
      const selected = file.path === selectedPath;
      const name = names?.get(file.path) ?? (files.length > 1 ? file.path : fileNameFromPath(file.path));
      return <div className="diff-item" key={file.path}>
        <button type="button" className="diff-file" data-reveal-file={file.path} title={file.path} aria-pressed={selected}
          aria-label={summary ? `在右侧查看 ${file.path}` : `查看 ${file.path} 的 patch`} onClick={() => onSelectFile(file)}>
          <FileTypeIcon path={file.path} />
          <span className="diff-name">{name}</span>
          <span className="file-row-meta">
            {file.status && (!summary || file.status === "untracked") && <em>{statusLabels[file.status]}</em>}
            <Delta file={file} />
          </span>
          {selected && !summary ? <ChevronDownIcon size={15} /> : <ChevronRightIcon size={15} />}
        </button>
        {onRevertFile && <button type="button" className="diff-undo" disabled={revertDisabled}
          aria-label={`撤销 ${file.path}`} title={revertDisabled ? revertTitle : `仅撤销 ${file.path} 的变更`}
          onClick={() => onRevertFile(file)}><UndoIcon size={14} /></button>}
      </div>;
    })}
    {onToggleExpanded && files.length > 3 && <button type="button" className="diff-expand" aria-expanded={expanded} onClick={onToggleExpanded}>
      {expanded ? "收起文件" : `再显示 ${files.length - visible.length} 个文件`}
      <ChevronDownIcon size={13} aria-hidden="true" />
    </button>}
  </div>;
}

function DiffActions({ props, revertTitle }: { props: DiffCardProps; revertTitle: string }) {
  const { onDock, onRefresh, checkpoint, onRevert, revertDisabled, onReview, approval } = props;
  const revert = checkpoint ? "回退本轮" : "撤销";
  const approved = approval === "approved";
  const reviewLabel = approved ? "已审阅" : "标记已审阅";
  const scope = `全部 ${props.changedFiles.length} 个文件`;
  return <div className="diff-toolbar">
    {onDock && <button type="button" onClick={onDock} title="在右侧审阅变更" aria-label="在右侧审阅变更">
      <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <rect x="2" y="3" width="16" height="14" rx="2" /><path d="M12 3v14" />
      </svg>
    </button>}
    {onRefresh && <button type="button" aria-label="刷新改动" title="重新读取所有文件的 Git 变更" onClick={onRefresh}>
      <RefreshIcon size={14} />
    </button>}
    <button type="button" onClick={onRevert} aria-label={revert} disabled={revertDisabled} title={revertTitle}>
      <UndoIcon size={14} />{checkpoint && revert}
    </button>
    <button type="button" className="mark-reviewed" onClick={onReview} disabled={approved} aria-label={reviewLabel}
      title={approved ? `已审阅${scope}` : `将${scope}标记为已审阅。仅更新本地标注，不会批准工具执行或修改仓库。`}>
      <CheckIcon size={15} />{!props.docked && reviewLabel}
    </button>
  </div>;
}

function extension(path: string) {
  const name = fileNameFromPath(path);
  return name.lastIndexOf(".") > 0 ? name.slice(name.lastIndexOf(".") + 1) : "";
}

type SplitRow =
  | { kind: "meta"; line: DiffLine }
  | { kind: "pair"; left?: DiffLine; right?: DiffLine };

function pairDiffRows(lines: DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.kind === "meta" || line.kind === "hunk") {
      rows.push({ kind: "meta", line });
      i++;
      continue;
    }
    if (line.kind === "context") {
      rows.push({ kind: "pair", left: line, right: line });
      i++;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i]!.kind === "del") {
      dels.push(lines[i]!);
      i++;
    }
    while (i < lines.length && lines[i]!.kind === "add") {
      adds.push(lines[i]!);
      i++;
    }
    const count = Math.max(dels.length, adds.length);
    for (let k = 0; k < count; k++) {
      rows.push({ kind: "pair", left: dels[k], right: adds[k] });
    }
  }
  return rows;
}

const PatchBody = memo(function PatchBody({ path, patch, error, docked, mode = "unified" }: {
  path: string; patch?: GitFilePatch; error?: string; docked?: boolean; mode?: "unified" | "split";
}) {
  if (error) return <p className="diff-message" role="alert">{error}</p>;
  if (!patch) return <p className="diff-message" role="status">正在读取 patch...</p>;
  return patch.sections.map(section => {
    const lines = parseUnifiedDiff(section.patch);
    const firstHunk = lines.findIndex(line => line.kind === "hunk");
    // Avoid running the highlighter on thousands of separate lines for large patches.
    const language = docked && lines.length <= 500 && section.patch.length <= 50_000 ? extension(path) : undefined;
    const renderCode = (text: string) => {
      const html = language ? highlightCode(text, language) : undefined;
      return html ? <span className="diff-text" dangerouslySetInnerHTML={{ __html: html }} /> : <span className="diff-text">{text}</span>;
    };
    const visibleLines = docked
      ? lines.filter((line, index) => !(index === firstHunk || (index < firstHunk && /^(diff --git |index |--- |\+\+\+ )/.test(line.text))))
      : lines;

    return <div className="patch-section" key={section.title}>
      {(!docked || patch.sections.length > 1) && <h4>{section.title}</h4>}
      {firstHunk < 0 ? <pre className="diff-message">{section.patch}</pre> : mode === "split" ? (
        <div className="diff-code diff-split" role="region" aria-label={section.title}>
          {pairDiffRows(visibleLines).map((row, index) => row.kind === "meta" ? (
            <div className={`diff-line diff-line-${row.line.kind} diff-split-meta`} key={index}>{row.line.text}</div>
          ) : (
            <div className="diff-split-row" key={index}>
              <div className={`diff-split-cell ${row.left ? `diff-line-${row.left.kind}` : "diff-line-empty"}`}>
                <span className="diff-ln" aria-hidden="true">{row.left?.oldLine}</span>
                <span className="diff-marker" aria-hidden="true">{row.left?.marker}</span>
                {row.left ? renderCode(row.left.text) : <span className="diff-text" />}
              </div>
              <div className={`diff-split-cell ${row.right ? `diff-line-${row.right.kind}` : "diff-line-empty"}`}>
                <span className="diff-ln" aria-hidden="true">{row.right?.newLine}</span>
                <span className="diff-marker" aria-hidden="true">{row.right?.marker}</span>
                {row.right ? renderCode(row.right.text) : <span className="diff-text" />}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="diff-code" role="region" aria-label={section.title}>
          {lines.map((line, index) => {
            // The dock already names the file. Preserve mode changes, renames and subsequent hunk boundaries.
            if (docked && (index === firstHunk || (index < firstHunk && /^(diff --git |index |--- |\+\+\+ )/.test(line.text)))) return null;
            const isCode = line.kind !== "meta" && line.kind !== "hunk";
            const html = language && isCode ? highlightCode(line.text, language) : undefined;
            return <div className={`diff-line diff-line-${line.kind}`} key={index}>
              {!docked && <span className="diff-ln" aria-hidden="true">{line.oldLine}</span>}
              <span className="diff-ln" aria-hidden="true">{line.newLine ?? (docked ? line.oldLine : undefined)}</span>
              <span className="diff-marker" aria-hidden="true">{isCode && line.marker}</span>
              {html ? <span className="diff-text" dangerouslySetInnerHTML={{ __html: html }} /> : <span className="diff-text">{line.text}</span>}
            </div>;
          })}
        </div>
      )}
    </div>;
  });
});

function suggestCommitMessage(files: ChangedFile[]): string {
  if (files.length === 1) return `update ${fileNameFromPath(files[0]!.path)}`;
  const names = files.slice(0, 2).map(f => fileNameFromPath(f.path)).join(", ");
  return files.length > 2 ? `update ${names} and ${files.length - 2} more files` : `update ${names}`;
}

export function DiffCard(props: DiffCardProps) {
  const { docked, branch, checkpoint, cumulative, approval, changedFiles, expanded, selectedPatch, selectedPatchError,
    selectedPatchPath, onSelectFile, onClosePatch, onRevertFile, onToggleExpanded, revertDisabled,
    onCommit, onMergeWorktree, onCleanupWorktree } = props;
  const [diffMode, setDiffMode] = useState<"unified" | "split">("unified");
  const [commitOpen, setCommitOpen] = useState(false);
  const [commitMessage, setCommitMessage] = useState("");
  const [gitBusy, setGitBusy] = useState(false);
  const [gitError, setGitError] = useState("");
  const selectedIndex = changedFiles.findIndex(file => file.path === selectedPatchPath);
  const selected = changedFiles[selectedIndex];
  const totals = changedFiles.reduce(
    (sum, file) => ({ plus: sum.plus + file.plus, minus: sum.minus + file.minus }),
    { plus: 0, minus: 0 }
  );
  const revertTitle = revertDisabled
    ? "仅独立任务工作树支持一键撤销，避免误删主目录未提交改动"
    : checkpoint
      ? "回退本轮的全部变更，恢复至本轮开始前的状态"
      : `将全部 ${changedFiles.length} 个文件恢复到 HEAD，会丢弃已暂存和未暂存改动`;

  const actions = <DiffActions props={props} revertTitle={revertTitle} />;
  const title = `${cumulative ? "本任务共改动" : "本轮改动"} ${changedFiles.length} 个文件`;
  const files = <DiffFiles files={changedFiles} expanded={!!docked || expanded} selectedPath={selectedPatchPath}
    onSelectFile={file => selected === file && onClosePatch ? onClosePatch() : onSelectFile(file)}
    onToggleExpanded={docked ? undefined : onToggleExpanded} onRevertFile={onRevertFile} revertDisabled={revertDisabled} revertTitle={revertTitle} />;
  const navigation = selected && changedFiles.length > 1 && <div className="diff-navigation">
    <button type="button" aria-label="上一个文件" title="上一个文件" disabled={!selectedIndex}
      onClick={() => onSelectFile(changedFiles[selectedIndex - 1])}><ChevronDownIcon size={15} /></button>
    <span>{selectedIndex + 1}/{changedFiles.length}</span>
    <button type="button" aria-label="下一个文件" title="下一个文件" disabled={selectedIndex === changedFiles.length - 1}
      onClick={() => onSelectFile(changedFiles[selectedIndex + 1])}><ChevronDownIcon size={15} /></button>
  </div>;
  const modeToggle = selected && (
    <div className="diff-mode-toggle" role="group" aria-label="Diff 视图">
      <button type="button" aria-pressed={diffMode === "unified"} onClick={() => setDiffMode("unified")}>统一</button>
      <button type="button" aria-pressed={diffMode === "split"} onClick={() => setDiffMode("split")}>并排</button>
    </div>
  );
  const patch = selected && <>
    {props.reviewCwd && selectedPatch?.sections.map(({title,patch:expected}) =>
      ["未暂存变更","已暂存变更"].includes(title) && [...expected.matchAll(/^@@ .+$/gm)].map(([heading],index) => {
        async function apply(action:string) {
          if (action==="discard" && !await confirmAction("永久丢弃这一段未暂存修改？此操作无法自动恢复。")) return;
          setGitBusy(true);
          setGitError("");
          try {
            await invoke("review_hunk",{cwd:props.reviewCwd,path:selected!.path,expected,index,action});
            props.onRefresh?.();
          } catch(e) {setGitError(String(e));}
          finally {setGitBusy(false);}
        }
        return <div key={title+index} className="review-piece"><code>{heading}</code>
          {title==="已暂存变更" ? <button disabled={gitBusy} onClick={()=>void apply("unstage")}>撤销暂存</button> : <>
          <button disabled={gitBusy} onClick={()=>void apply("stage")}>接受并暂存</button>
          <button disabled={gitBusy} onClick={()=>void apply("discard")}>丢弃此段</button></>}</div>;
      }))}
    <PatchBody path={selected.path} patch={selectedPatch} error={selectedPatchError} docked={docked} mode={diffMode} /></>;

  async function runGitAction(action: () => Promise<void>) {
    setGitBusy(true);
    setGitError("");
    try {
      await action();
    } catch (error) {
      setGitError(error instanceof Error ? error.message : String(error));
    } finally {
      setGitBusy(false);
    }
  }

  const gitWorkflowBar = (onCommit || (cumulative && (onMergeWorktree || onCleanupWorktree))) && (
    <div className="diff-git-workflow">
      <div className="diff-git-actions">
        {onCommit && changedFiles.length > 0 && (
          <button
            type="button"
            className="diff-git-btn"
            disabled={gitBusy}
            onClick={() => {
              if (!commitOpen && !commitMessage.trim()) {
                setCommitMessage(suggestCommitMessage(changedFiles));
              }
              setCommitOpen(v => !v);
            }}
          >
            提交更改
          </button>
        )}
        {cumulative && onMergeWorktree && (
          <button
            type="button"
            className="diff-git-btn primary"
            disabled={gitBusy}
            onClick={() => void runGitAction(() => onMergeWorktree(true))}
          >
            合并到主分支并清理
          </button>
        )}
        {cumulative && onCleanupWorktree && (
          <button
            type="button"
            className="diff-git-btn"
            disabled={gitBusy}
            onClick={() => void runGitAction(onCleanupWorktree)}
          >
            清理工作树
          </button>
        )}
      </div>
      {commitOpen && onCommit && (
        <form
          className="diff-commit-form"
          onSubmit={event => {
            event.preventDefault();
            if (!commitMessage.trim() || gitBusy) return;
            void runGitAction(async () => {
              await onCommit(commitMessage.trim());
              setCommitMessage("");
              setCommitOpen(false);
            });
          }}
        >
          <input
            aria-label="提交说明"
            placeholder="输入 Git commit message…"
            value={commitMessage}
            disabled={gitBusy}
            onChange={e => setCommitMessage(e.target.value)}
          />
          <button type="submit" className="diff-git-btn primary" disabled={gitBusy || !commitMessage.trim()}>
            {gitBusy ? "提交中…" : "确认提交"}
          </button>
        </form>
      )}
      {gitError && <p className="diff-git-error" role="alert">{gitError}</p>}
    </div>
  );

  if (docked) return <article className="diff-review" aria-label={title}>
    <header className="diff-heading">
      {selected ? <>
        <button type="button" className="diff-current" aria-label={`返回变更列表，当前文件 ${selected.path}`}
          title={`返回变更列表 · ${selected.path}`} disabled={!onClosePatch} onClick={onClosePatch}>
          <FileTypeIcon path={selected.path} />
          <span className="diff-name">{fileNameFromPath(selected.path)}</span>
          <ChevronDownIcon size={14} />
        </button>
        <Delta file={selected} />
        {modeToggle}
        {navigation}
      </> : <strong>{title}</strong>}
    </header>
    <div className="diff-scroll" key={selected?.path} aria-label={selected ? `${selected.path} patch` : title} role="region">
      {selected ? patch : files}
    </div>
    {gitWorkflowBar}
    <footer className="diff-footer">
      {branch && <span className="diff-branch" title={branch}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
          <path d="M4 2v9m0 0c0-4 8-1 8-6" /><circle cx="12" cy="3" r="2" /><circle cx="4" cy="13" r="2" />
        </svg>
        <span>{branch}</span>
      </span>}
      {actions}
      {selected && <span className="diff-extension">{extension(selected.path).toUpperCase()}</span>}
    </footer>
  </article>;

  return <article className="diff-card diff-inline">
    <header className="diff-overview">
      <strong>{title}</strong>
      {changedFiles.length > 1 && changedFiles.some(file => file.status !== "untracked") &&
        <span title={cumulative ? undefined : "相对上次提交，可能包含本轮之前的改动"}>
          <Delta file={totals} />
        </span>}
      {actions}
    </header>
    {files}
    {gitWorkflowBar}
    {selected && <section className="patch-viewer" aria-label={`${selected.path} patch`}>
      <header className="patch-viewer-header">
        <strong title={selected.path}>{fileNameFromPath(selected.path)}</strong>
        {modeToggle}
        {navigation}
        {onClosePatch && <button type="button" aria-label="关闭 patch 预览" onClick={onClosePatch}>收起</button>}
      </header>
      {patch}
    </section>}
    {approval === "reverted" && <div className="approval-state reverted" role="status">已撤销这组变更</div>}
  </article>;
}
