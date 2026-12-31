import {CodeReader,DataGrid} from "./ReadingTools";
import { saveSnippet } from "../utils/chatExport";
import { avatarGlyph, avatarStyle } from "../utils/botAvatar";
import { FileTypeIcon } from "./FileTypeIcon";
import { SparkleIcon } from "./Icons";
import "./transcript.css";
import { memo, useEffect, useMemo, useRef, useState } from "react";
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
  onCompare?:(index:number)=>void;
  onQuote?: (text: string) => void;
  onRetry?: () => void;
  onFork?: (index: number) => void;
  /** Shown on the latest failed turn to switch to a backup/other model and retry. */
  onSwitchModelRetry?: () => void;
  switchModelLabel?: string;
  /** Opens the record of the run this error ended. */
  onShowDetails?: () => void;
  onOpenFile?: (ref: FileReference) => void;
};

export const COLLAPSE_THRESHOLD = 500;

export function AssistantHeading({ author, meta }: { author?: string; meta?: TranscriptItem["meta"] }) {
  return <div className="reply-author default-assistant">
    <SparkleIcon size={16} aria-hidden="true" />
    {author || "助手"}
    {meta?.effort && <em className="reply-meta-effort">· {meta.effort}</em>}
    {meta?.profile && <kbd className="reply-meta-profile">{meta.profile}</kbd>}
  </div>;
}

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

function ErrorDetails({
  text,
  onRetry,
  onSwitchModelRetry,
  switchModelLabel,
  onShowDetails
}: {
  text: string;
  onRetry?: () => void;
  onSwitchModelRetry?: () => void;
  switchModelLabel?: string;
  onShowDetails?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { title, advice } = useMemo(() => describeRunError(text), [text]);

  return (
    <>
      <div className="error-card-head">
        <svg className="error-card-icon" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="8" cy="8" r="6.5" />
          <path d="M8 4.8v3.7M8 11.2h.01" />
        </svg>
        <strong>{title}</strong>
      </div>
      <span className="error-card-advice">{advice}</span>
      {text.includes(IMAGE_HINT) && <span className="error-card-advice">{IMAGE_HINT}</span>}
      {(onRetry || onSwitchModelRetry) && (
        <div className="error-actions">
          {onRetry && (
            <button type="button" className="error-action-primary" onClick={onRetry} title="重新发送上一条请求">
              <svg width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 3v5h5M3 8a7 7 0 1 1 .6 5" />
              </svg>
              重试
            </button>
          )}
          {onSwitchModelRetry && (
            <button type="button" className="error-action-secondary" onClick={onSwitchModelRetry}>
              {switchModelLabel || "换模型继续"}
            </button>
          )}
        </div>
      )}
      <div className="error-links">
        <button type="button" className="error-raw-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "收起原始信息" : "查看原始信息"}
        </button>
        {onShowDetails && <button type="button" className="error-raw-toggle" onClick={onShowDetails}>运行详情</button>}
      </div>
      {expanded && (
        <div className="error-raw-body">
          <pre>{text}</pre>
          <CopyButton text={text} />
        </div>
      )}
    </>
  );
}

function safeStorageGet(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function safeStorageSet(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* ignore quota/storage errors */ }
}

export const TranscriptMessage = memo(function TranscriptMessage({ index, message, collapsible, latest, continuation, stepLabel, emoji, onEdit, onCompare, onQuote, onRetry, onFork, onSwitchModelRetry, switchModelLabel, onShowDetails, onOpenFile }: TranscriptMessageProps) {
  const noteKey="botyard.note."+message.id;
  const [marked,mark]=useState(()=>safeStorageGet(noteKey+".marked")==="1");
  const [note,annotate]=useState(()=>safeStorageGet(noteKey)||"");
  const [editingNote,editNote]=useState(false);
  const noteSaveTimer=useRef<number | undefined>(undefined);
  const [brief,summarize]=useState(false);
  const [folded,fold]=useState(false);
  useEffect(() => () => { if (noteSaveTimer.current !== undefined) window.clearTimeout(noteSaveTimer.current); }, []);
  const className = getMessageClass(message, index);
  const needsMarkdown = message.tone !== "user" && message.tone !== "tool" && message.tone !== "error" && !message.approval && !isApprovalMessage(message.text);
  const parsedBlocks = useMemo(
    () => needsMarkdown ? parseMarkdownBlocks(message.text) : undefined,
    [needsMarkdown, message.text]
  );
  // Wide content (code, tables) breaks the bubble layout, so those messages stay full width.
  const wide = useMemo(
    () => collapsible && className === "agent-line" && !!parsedBlocks
      ? parsedBlocks.some(block => block.type === "code" || block.type === "table")
      : false,
    [collapsible, className, parsedBlocks]);

  const sent = message.timestamp ?? Number(/^message-(\d{13})-/.exec(message.id)?.[1]);
  const extra = <>
    {Number.isFinite(sent) && sent > 0 && <time className="message-clock" title={new Date(sent).toLocaleString()}>{new Date(sent).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})}</time>}
    {onQuote && <button type="button" title="引用消息" aria-label="引用消息" onClick={() => onQuote(message.text.split("\n").map(line => "> " + line).join("\n") + "\n\n")}>❞</button>}
  </>;
  if (message.tone === "user") {
    return (
      <div data-message-index={index} className={className}>
        <ContextReferences references={message.contextReferences} />
        {message.text}
        <div className="reply-actions">
          {extra}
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
        <ErrorDetails
          text={message.text}
          onRetry={onRetry}
          onSwitchModelRetry={onSwitchModelRetry}
          switchModelLabel={switchModelLabel}
          onShowDetails={onShowDetails}
        />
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
  const assistant = !collapsible && !message.botId && !message.subagent && className === "agent-line";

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
      data-summary={stepLabel === "协调总结" || undefined}
      data-marked={marked} data-wide={wide || stepLabel === "协调总结" || undefined}
      aria-label={continuation ? message.author : undefined}>
      {!continuation && assistant && <AssistantHeading author={message.author} meta={message.meta} />}
      {!continuation && !assistant && message.author && message.tone !== "subtle" && (
        <div className="reply-author">
          <span aria-hidden="true" style={avatarStyle(message.author)}>{avatarGlyph(message.author, emoji)}</span>
          {message.author}
          {stepLabel && <small>{stepLabel}</small>}
        </div>
      )}
      {editingNote?<textarea aria-label="消息批注" maxLength={2000} value={note} onChange={e=>{
        const next=e.target.value;
        annotate(next);
        if (noteSaveTimer.current !== undefined) window.clearTimeout(noteSaveTimer.current);
        noteSaveTimer.current = window.setTimeout(() => { safeStorageSet(noteKey, next); noteSaveTimer.current = undefined; }, 250);
      }} onBlur={()=>{
        if (noteSaveTimer.current !== undefined) { window.clearTimeout(noteSaveTimer.current); noteSaveTimer.current = undefined; }
        safeStorageSet(noteKey, note);
        editNote(false);
      }} autoFocus/>:note&&<aside className="reply-note">{note}</aside>}
      {brief&&<aside className="reply-note">本地摘录 · {message.text.split(/\n|。/).map(v=>v.trim()).filter(v=>v.length>9&&!v.startsWith("```")).slice(0,4).map(v=>v.slice(0,90)).join("。")}</aside>}
      {folded ? <button type="button" className="folded-text" onClick={()=>fold(false)}>{message.text.slice(0,55)}… 展开</button> : collapsible && message.author && className === "agent-line" && message.text.length > COLLAPSE_THRESHOLD
        ? <FoldableBody text={message.text} open={!!latest}><MarkdownContent text={message.text} blocks={parsedBlocks} onOpenFile={onOpenFile} /></FoldableBody>
        : <MarkdownContent text={message.text} blocks={parsedBlocks} onOpenFile={onOpenFile} />}
      {className === "agent-line" && message.text.trim() && (
        <div className="reply-actions">
          {extra}
          <button className="reply-word" type="button" aria-expanded={!folded} onClick={e=>{
            const row=e.currentTarget.closest("[data-message-index]");
            fold(!folded);requestAnimationFrame(()=>row?.scrollIntoView?.({block:"nearest"}));
          }}>{folded?"展开":"折叠"}</button>
          <button className="reply-word" type="button" onClick={()=>editNote(true)}>批注</button>
          <button className="reply-word" type="button" aria-pressed={marked} onClick={()=>{mark(!marked);safeStorageSet(noteKey+".marked",marked?"0":"1")}}>高亮</button>
          {message.text.length>500&&<button className="reply-word" type="button" onClick={()=>summarize(!brief)}>摘要</button>}
          {onCompare&&<button className="reply-word" type="button" onClick={()=>onCompare(index)}>对比</button>}
          <CopyButton text={message.text} message="复制回复" />
          {onRetry && <RetryButton retry={onRetry} />}
          {onFork && (
            <button
              type="button"
              data-feedback="false"
              aria-label="从这里分支"
              title="从这条回复分出新对话"
              onClick={() => onFork(index)}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="4.5" cy="3.5" r="1.8" />
                <circle cx="11.5" cy="3.5" r="1.8" />
                <circle cx="4.5" cy="12.5" r="1.8" />
                <path d="M4.5 5.3v5.4M11.5 5.3c0 3-7 2.2-7 5.4" />
              </svg>
            </button>
          )}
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

export function MarkdownContent({ text, blocks: preParsed, onOpenFile }: { text: string; blocks?: MarkdownBlock[]; onOpenFile?: (ref: FileReference) => void }) {
  const blocks = useMemo(() => preParsed ?? parseMarkdownBlocks(text), [preParsed, text]);

  const [limit,increase]=useState(150);
  useEffect(()=>{
    if(blocks.length<=limit)return;
    const timer=window.setTimeout(()=>increase(n=>n+150),32);
    return ()=>window.clearTimeout(timer)
  },[limit,blocks.length]);
  const headings = useMemo(() => blocks.filter(b => b.type === "heading"), [blocks]);
  return (
    <div className="markdown-message">
      {headings.length >= 3 && text.length >= 600 && <details className="message-toc">
        <summary>本条目录 · {headings.length} 节</summary>
        {headings.map((h,i) => <button key={i} type="button" onClick={e => {
          const container = e.currentTarget.closest(".markdown-message");
          container?.querySelectorAll<HTMLElement>(":scope > :is(h1,h2,h3,h4,h5,h6)")[i]?.scrollIntoView({block:"center"});
        }}>{h.text.replace(/\*\*|`/g,"")}</button>)}
      </details>}
      {blocks.slice(0,limit).map((block, index) => renderMarkdownBlock(block, index, onOpenFile))}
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
      return <DataGrid key={index} block={block} onOpenFile={onOpenFile}/>;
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

function snippetPreviewKind(lang?: string): "html" | "svg" | null {
  const normalized = lang?.trim().toLowerCase();
  if (normalized === "html" || normalized === "htm") return "html";
  if (normalized === "svg") return "svg";
  return null;
}

function Snippet({ text, output = false, lang, closed = true }: { text: string; output?: boolean; lang?: string; closed?: boolean }) {
  const [full, setFull] = useState(false);
  const [reading,read]=useState(false);
  const [wrap, setWrap] = useState(false);
  const [preview, setPreview] = useState(false);
  useEffect(() => { setPreview(false); }, [lang]);
  const kind = output ? "tool-output" : "markdown-code";
  const previewKind = !output && closed ? snippetPreviewKind(lang) : null;
  // A code fence still being streamed has no closing ``` yet; highlighting it risks flicker as tokens shift mid-stream.
  // The object itself is kept: React rewrites innerHTML, and drops any text selection, whenever it changes.
  const lineCount = useMemo(() => text.split("\n").length, [text]);
  const html = useMemo(() => {
    const highlighted = closed ? highlightCode(text, lang) : undefined;
    return highlighted ? { __html: highlighted } : undefined;
  }, [text, lang, closed]);

  return (
    <div className="snippet" data-full={full || lineCount <= 14} data-wrap={wrap}>
      <div className="snippet-controls">
        <span>{output ? "输出" : lang ?? "代码"} · {lineCount} 行</span>
        {previewKind && (
          <button type="button" aria-pressed={preview} onClick={() => setPreview(v => !v)}>
            {preview ? "源码" : "预览"}
          </button>
        )}
        {!preview && <button type="button" aria-pressed={wrap} onClick={() => setWrap(!wrap)}>自动换行</button>}
        {!preview && lineCount > 14 && <button type="button" aria-pressed={full} onClick={() => setFull(!full)}>{full ? "收起" : "展开"}</button>}
        {!output && closed && <button type="button" onClick={() => void saveSnippet(text, lang).catch(e => window.alert("保存失败 " + String(e)))}>另存为</button>}
        <button type="button" onClick={()=>read(true)}>全屏查找</button>
        <CopyButton text={text} />
      </div>
      {reading&&<CodeReader text={text} close={()=>read(false)}/>}
      {preview && previewKind === "html" ? (
        <div className="snippet-preview-html">
          <iframe
            className="snippet-preview-iframe"
            title="HTML 代码块预览"
            sandbox="allow-scripts"
            src={`data:text/html;charset=utf-8,${encodeURIComponent(text)}`}
          />
        </div>
      ) : preview && previewKind === "svg" ? (
        <div className="snippet-preview-svg-stage">
          <img
            className="snippet-preview-svg"
            alt="SVG 代码块预览"
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`}
          />
        </div>
      ) : (
        <pre className={kind}>{html
          ? <code className={kind + "-body"} dangerouslySetInnerHTML={html} />
          : <code className={kind + "-body"}>{text}</code>}</pre>
      )}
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
