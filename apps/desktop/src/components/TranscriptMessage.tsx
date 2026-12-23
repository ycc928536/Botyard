import { avatarGlyph, avatarStyle } from "../utils/botAvatar";
import { FileTypeIcon } from "./FileTypeIcon";
import "./transcript.css";
import { memo, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import type { ApprovalDecision, ApprovalRecord, TranscriptItem } from "../types/app";
import type { FileReference } from "../utils/openEditor";
import { IMAGE_HINT } from "../utils/chatImages";
import { describeRunError } from "../utils/runError";
import { highlightCode } from "../utils/highlight";
import {
  parseMarkdownBlocks,
  renderInlineMarkdown,
  isMultilineOutput,
  isApprovalMessage,
  isCommandTool,
  looksLikeCommand,
  looksLikeCommandOutput,
  fileNameFromPath,
  type MarkdownBlock,
  type MarkdownListBlock
} from "../utils/markdown";

type TranscriptMessageProps = {
  index: number;
  message: TranscriptItem;
  /** Group chat: long member replies fold up unless they are the latest message. */
  collapsible?: boolean;
  latest?: boolean;
  continuation?: boolean;
  stepLabel?: string;
  /** Emoji avatar of the authoring bot, when it has one. */
  emoji?: string;
  onEdit?: (message: TranscriptItem) => void;
  onRetry?: () => void;
  onOpenFile?: (ref: FileReference) => void;
};

export const COLLAPSE_THRESHOLD = 500;

function FoldableBody({ text, open, children }: { text: string; open: boolean; children: ReactNode }) {
  const [manual, setManual] = useState<boolean>();
  const expanded = manual ?? open;
  return (
    <>
      <div className={expanded ? "foldable" : "foldable folded"}>{children}</div>
      <button type="button" className="fold-toggle" aria-expanded={expanded} onClick={() => setManual(!expanded)}>
        {expanded ? "收起" : `展开全文（${text.length} 字）`}
      </button>
    </>
  );
}

function ErrorDetails({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const { title, advice } = useMemo(() => describeRunError(text), [text]);

  return (
    <>
      <strong>{title}</strong>
      <span>{advice}</span>
      {text.includes(IMAGE_HINT) && <span>{IMAGE_HINT}</span>}
      <button type="button" className="error-raw-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? "收起原始信息" : "查看原始信息"}
      </button>
      {expanded && (
        <div className="error-raw-body">
          <pre>{text}</pre>
          <CopyButton text={text} />
        </div>
      )}
    </>
  );
}

export const TranscriptMessage = memo(function TranscriptMessage({ index, message, collapsible, latest, continuation, stepLabel, emoji, onEdit, onRetry, onOpenFile }: TranscriptMessageProps) {
  const className = getMessageClass(message, index);
  // Wide content (code, tables) breaks the bubble layout, so those messages stay full width.
  const wide = useMemo(
    () => collapsible && className === "agent-line"
      ? parseMarkdownBlocks(message.text).some(block => block.type === "code" || block.type === "table")
      : false,
    [collapsible, className, message.text]);

  if (message.tone === "user") {
    return (
      <div data-message-index={index} className={className}>
        <ContextReferences references={message.contextReferences} />
        {message.text}
        <div className="reply-actions">
          <CopyButton text={message.text} message="复制消息" />
          {onEdit && (
            <button type="button" data-feedback="false" aria-label="编辑消息" title="在输入框中编辑消息" onClick={() => onEdit(message)}>
              <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 17l4-1L17 6l-3-3L4 13zM12 5l3 3" />
              </svg>
            </button>
          )}
        </div>
      </div>
    );
  }

  if (message.tone === "tool") {
    return <div data-message-index={index} className={className}>{renderToolMessage(message.text)}</div>;
  }

  if (message.tone === "error") {
    return (
      <div data-message-index={index} className={className}>
        <ErrorDetails text={message.text} />
        {onRetry && <div className="reply-actions"><RetryButton retry={onRetry} /></div>}
      </div>
    );
  }

  if (message.approval) {
    return (
      <div data-message-index={index} data-decision={message.approval.decision} className={`${className} approval-notice`}>
        <span className="approval-badge">审批</span>
        <span className="approval-copy">{approvalRecordLabel(message.approval)}</span>
      </div>
    );
  }

  const isApprovalNotice = isApprovalMessage(message.text);

  if (isApprovalNotice) {
    return (
      <div data-message-index={index} className={`${className} approval-notice`}>
        <span className="approval-badge">审批</span>
        <span className="approval-copy">{message.text}</span>
      </div>
    );
  }

  return (
    <div data-message-index={index} className={className} data-continuation={continuation || undefined}
      data-member={collapsible && message.author && className === "agent-line" ? true : undefined}
      data-wide={wide || undefined}
      aria-label={continuation ? message.author : undefined}>
      {!continuation && message.author && message.tone !== "subtle" && (
        <div className="reply-author">
          <span aria-hidden="true" style={avatarStyle(message.author)}>{avatarGlyph(message.author, emoji)}</span>
          {message.author}
          {stepLabel && <small>{stepLabel}</small>}
        </div>
      )}
      {collapsible && message.author && className === "agent-line" && message.text.length > COLLAPSE_THRESHOLD
        ? <FoldableBody text={message.text} open={!!latest}><MarkdownContent text={message.text} onOpenFile={onOpenFile} /></FoldableBody>
        : <MarkdownContent text={message.text} onOpenFile={onOpenFile} />}
      {className === "agent-line" && message.text.trim() && (
        <div className="reply-actions">
          <CopyButton text={message.text} message="复制回复" />
          {onRetry && <RetryButton retry={onRetry} />}
        </div>
      )}
    </div>
  );
});

const APPROVAL_DECISION_LABEL: Record<ApprovalDecision, string> = {
  pending: "等待确认",
  allowed: "已允许",
  denied: "已拒绝",
  expired: "未处理"
};

function approvalRecordLabel(approval: ApprovalRecord): string {
  return `${APPROVAL_DECISION_LABEL[approval.decision]} · ${approval.toolName} · ${approval.summary}`;
}

function getMessageClass(message: TranscriptItem, index: number) {
  if (message.tone === "error") return "agent-line error";
  if (message.tone === "tool") return "agent-line tool";
  if (message.tone === "user") return "agent-line user";
  if (message.tone === "team-notice") return "agent-line team-notice";
  if (message.tone === "subtle" || (index === 0 && !message.tone && !message.author)) return "agent-line subtle";
  return "agent-line";
}

function ContextReferences({ references }: { references?: string[] }) {
  if (!references || references.length === 0) return null;

  return (
    <span className="context-reference-list">
      {references.map((reference) => <ContextReferenceChip key={reference} path={reference} />)}
    </span>
  );
}

function ContextReferenceChip({ path }: { path: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard?.writeText(path);
      setCopied(true);
    } catch {
      // Clipboard can be unavailable outside a secure context; ignore.
    }
  }

  return (
    <span
      className="context-reference"
      title={path}
      role="button"
      tabIndex={0}
      aria-live="polite"
      onClick={copy}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          void copy();
        }
      }}
    >
      <FileTypeIcon path={path} />
      <strong>{copied ? "已复制路径" : fileNameFromPath(path)}</strong>
    </span>
  );
}

function MarkdownContent({ text, onOpenFile }: { text: string; onOpenFile?: (ref: FileReference) => void }) {
  const blocks = useMemo(() => parseMarkdownBlocks(text), [text]);

  return (
    <div className="markdown-message">
      {blocks.map((block, index) => renderMarkdownBlock(block, index, onOpenFile))}
    </div>
  );
}

function renderList(block: MarkdownListBlock, key: React.Key, onOpenFile?: (ref: FileReference) => void): ReactNode {
  const items = block.items.map((item, itemIndex) => (
    <li key={itemIndex} data-task={item.checked === undefined ? undefined : item.checked ? "done" : "todo"}>
      {item.checked !== undefined && <input type="checkbox" checked={item.checked} readOnly tabIndex={-1} aria-label={item.checked ? "已完成" : "未完成"} />}
      <span>{renderInlineMarkdown(item.text, "", onOpenFile)}</span>
      {item.children && renderList(item.children, "nested", onOpenFile)}
    </li>
  ));
  return block.ordered
    ? <ol key={key} start={block.start !== undefined && block.start !== 1 ? block.start : undefined}>{items}</ol>
    : <ul key={key}>{items}</ul>;
}

function renderMarkdownBlock(block: MarkdownBlock, index: number, onOpenFile?: (ref: FileReference) => void): ReactNode {
  switch (block.type) {
    case "heading": {
      const Tag = (`h${block.level}`) as "h1" | "h2" | "h3" | "h4";
      return <Tag key={index}>{renderInlineMarkdown(block.text, "", onOpenFile)}</Tag>;
    }
    case "code":
      return <Snippet key={index} text={block.text} lang={block.lang} closed={block.closed} />;
    case "list":
      return renderList(block, index, onOpenFile);
    case "quote":
      return <blockquote key={index}>{block.blocks.map((inner, innerIndex) => renderMarkdownBlock(inner, innerIndex, onOpenFile))}</blockquote>;
    case "rule":
      return <hr key={index} />;
    case "table":
      return (
        <div className="markdown-table-wrap" key={index}>
          <table>
            <thead>
              <tr>{block.headers.map((header, cellIndex) => (
                <th key={cellIndex} data-align={block.align[cellIndex]}>{renderInlineMarkdown(header, "", onOpenFile)}</th>
              ))}</tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {block.headers.map((_, cellIndex) => (
                    <td key={cellIndex} data-align={block.align[cellIndex]}>{renderInlineMarkdown(row[cellIndex] ?? "", "", onOpenFile)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "paragraph":
      return <p key={index}>{renderInlineMarkdown(block.text, "", onOpenFile)}</p>;
  }
}

function renderToolMessage(text: string): ReactNode {
  if (isMultilineOutput(text)) return <CollapsedToolOutput text={text} />;

  const toolCall = /^([A-Za-z][\w-]*):\s*(.+)$/.exec(text.trim());
  if (!toolCall) return <span>{text}</span>;

  const [, toolName, target] = toolCall;
  const isCommand = isCommandTool(toolName) || looksLikeCommand(target);

  return (
    <span className={`tool-chip ${isCommand ? "command" : "file"}`}>
      <span className="tool-badge">{isCommand ? "命令" : toolName}</span>
      {isCommand ? (
        <code className="tool-command-line" title={target}>{target}</code>
      ) : (
        <span className="tool-target" title={target}>{target}</span>
      )}
    </span>
  );
}

function CollapsedToolOutput({ text }: { text: string }) {
  const lineCount = text.split("\n").length;
  const isCommand = looksLikeCommandOutput(text);
  const label = isCommand ? "命令输出" : "代码输出";

  return (
    <details className={`tool-collapsible ${isCommand ? "command" : "code"}`}>
      <summary>
        <span className="tool-badge">{label}</span>
        <span>{isCommand ? "查看终端输出" : "源码内容已折叠"}</span>
        <small>{lineCount} 行</small>
      </summary>
      <Snippet text={text} output />
    </details>
  );
}

function Snippet({ text, output = false, lang, closed = true }: { text: string; output?: boolean; lang?: string; closed?: boolean }) {
  const [wrap, setWrap] = useState(false);
  const kind = output ? "tool-output" : "markdown-code";
  // A code fence still being streamed has no closing ``` yet; highlighting it risks flicker as tokens shift mid-stream.
  const html = useMemo(() => closed ? highlightCode(text, lang) : undefined, [text, lang, closed]);

  return (
    <div className="snippet" data-wrap={wrap}>
      <div className="snippet-controls">
        <span>{output ? "输出" : lang ?? "代码"} · {text.split("\n").length} 行</span>
        <button type="button" aria-pressed={wrap} onClick={() => setWrap(!wrap)}>自动换行</button>
        <CopyButton text={text} />
      </div>
      <pre className={kind}>{html
        ? <code className={kind + "-body"} dangerouslySetInnerHTML={{ __html: html }} />
        : <code className={kind + "-body"}>{text}</code>}</pre>
    </div>
  );
}

function RetryButton({ retry }: { retry: () => void }) {
  return (
    <button type="button" onClick={retry} title="重新发送上一条请求" aria-label="重试">
      <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 3v5h5M3 8a7 7 0 1 1 .6 5" />
      </svg>
    </button>
  );
}

function CopyButton({ text, message }: { text: string; message?: "复制消息" | "复制回复" }) {
  const [feedback, setFeedback] = useState<{ label: string }>();

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(undefined), 1800);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback({ label: "已复制" });
    } catch {
      setFeedback({ label: "请手动复制" });
    }
  }

  return (
    <button type="button" onClick={copy} title={message} aria-label={feedback?.label ?? message} aria-live="polite" data-feedback={!!feedback}>
      {message && (
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
          <rect x="5.5" y="5.5" width="8.5" height="9" rx="1.7" />
          <path d="M3.5 10H3a1.5 1.5 0 0 1-1.5-1.5V3A1.5 1.5 0 0 1 3 1.5h5.5A1.5 1.5 0 0 1 10 3v.5" />
        </svg>
      )}
      {feedback?.label ?? (!message && "复制")}
    </button>
  );
}
