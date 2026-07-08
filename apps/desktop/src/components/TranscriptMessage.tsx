import type { ReactNode } from "react";
import type { TranscriptItem } from "../types/app";
import {
  parseMarkdownBlocks,
  renderInlineMarkdown,
  isMultilineOutput,
  isApprovalMessage,
  isCommandTool,
  looksLikeCommand,
  looksLikeCommandOutput,
  fileNameFromPath,
  type MarkdownBlock
} from "../utils/markdown";

type TranscriptMessageProps = {
  index: number;
  message: TranscriptItem;
};

export function TranscriptMessage({ index, message }: TranscriptMessageProps) {
  const className = getMessageClass(message, index);

  if (message.tone === "user") {
    return (
      <div className={className}>
        <ContextReferences references={message.contextReferences} />
        {message.text}
      </div>
    );
  }

  if (message.tone === "tool") {
    return <div className={className}>{renderToolMessage(message.text)}</div>;
  }

  if (message.tone === "error") {
    return (
      <div className={className}>
        <strong>Request failed</strong>
        <span>{message.text}</span>
      </div>
    );
  }

  const isApprovalNotice = isApprovalMessage(message.text);

  if (isApprovalNotice) {
    return (
      <div className={`${className} approval-notice`}>
        <span className="approval-badge">审批</span>
        <span className="approval-copy">{message.text}</span>
      </div>
    );
  }

  return (
    <div className={className}>
      <MarkdownContent text={message.text} />
    </div>
  );
}

function getMessageClass(message: TranscriptItem, index: number) {
  if (message.tone === "error") return "agent-line error";
  if (message.tone === "tool") return "agent-line tool";
  if (message.tone === "user") return "agent-line user";
  if (message.tone === "subtle" || index === 0) return "agent-line subtle";
  return "agent-line";
}

function ContextReferences({ references }: { references?: string[] }) {
  if (!references || references.length === 0) return null;

  return (
    <span className="context-reference-list">
      {references.map((reference) => (
        <span className="context-reference" key={reference}>
          <span className="context-reference-icon" aria-hidden="true" />
          <strong>{fileNameFromPath(reference)}</strong>
          <small>{reference}</small>
        </span>
      ))}
    </span>
  );
}

function MarkdownContent({ text }: { text: string }) {
  const blocks = parseMarkdownBlocks(text);

  return (
    <div className="markdown-message">
      {blocks.map((block, index) => renderMarkdownBlock(block, index))}
    </div>
  );
}

function renderMarkdownBlock(block: MarkdownBlock, index: number): ReactNode {
  switch (block.type) {
    case "heading":
      if (block.level === 2) return <h2 key={index}>{renderInlineMarkdown(block.text)}</h2>;
      if (block.level === 3) return <h3 key={index}>{renderInlineMarkdown(block.text)}</h3>;
      return <h4 key={index}>{renderInlineMarkdown(block.text)}</h4>;
    case "code":
      return <pre className="markdown-code" key={index}><code className="markdown-code-body">{block.text}</code></pre>;
    case "list":
      return (
        <ul key={index}>
          {block.items.map((item, itemIndex) => <li key={itemIndex}>{renderInlineMarkdown(item)}</li>)}
        </ul>
      );
    case "table":
      return (
        <div className="markdown-table-wrap" key={index}>
          <table>
            <thead>
              <tr>{block.headers.map((header, cellIndex) => <th key={cellIndex}>{renderInlineMarkdown(header)}</th>)}</tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {block.headers.map((_, cellIndex) => <td key={cellIndex}>{renderInlineMarkdown(row[cellIndex] ?? "")}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "paragraph":
      return <p key={index}>{renderInlineMarkdown(block.text)}</p>;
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
        <code className="tool-command-line">{target}</code>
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
      <pre className="tool-output"><code className="tool-output-body">{text}</code></pre>
    </details>
  );
}
