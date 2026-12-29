import type { ReactNode } from "react";
import { CheckIcon, ShieldIcon, XIcon } from "./Icons";

export type ApprovalPromptDetails = {
  description?: string;
  decisionReason?: string;
  blockedPath?: string;
};

export function ApprovalPromptCard({
  message,
  toolName,
  input,
  details,
  pending = false,
  stalled = false,
  error,
  onAllow,
  onAllowSession,
  allowSessionLabel,
  onDeny
}: {
  message: string;
  toolName?: string;
  /** Raw tool input; shown in full so a long command is never truncated. */
  input?: unknown;
  details?: ApprovalPromptDetails;
  pending?: boolean;
  /** The decision may already be on the sidecar; retrying could double-submit. */
  stalled?: boolean;
  error?: string;
  onAllow: () => void;
  onAllowSession?: () => void;
  allowSessionLabel?: string;
  onDeny: () => void;
}) {
  const title = toolName ? `Agent 想执行「${toolName}」` : "Agent 请求执行操作";
  const body = approvalInputBody(toolName, input);

  return (
    <article className="approval-prompt-card" aria-label="需要确认的操作">
      <span className="approval-prompt-edge" aria-hidden="true" />
      <div className="approval-prompt-icon">
        <ShieldIcon size={22} />
      </div>
      <div className="approval-prompt-copy">
        <strong>{title}</strong>
        {/* 默认文案只是把工具名再说一遍，卡片标题已有，不重复显示。 */}
        <p>{toolName && message === `${toolName} 需要在桌面端批准后才能执行。` ? "请确认是否允许执行。" : message}</p>
        {body ? (
          <div className="approval-prompt-body" role="region" tabIndex={0} aria-label="操作详情">
            {body}
          </div>
        ) : null}
        {details?.description ? <p className="approval-prompt-detail"><strong>说明</strong>{details.description}</p> : null}
        {details?.decisionReason ? <p className="approval-prompt-detail"><strong>原因</strong>{details.decisionReason}</p> : null}
        {details?.blockedPath ? <p className="approval-prompt-detail"><strong>涉及路径</strong>{details.blockedPath}</p> : null}
        {error ? <p className="approval-prompt-error">{error}</p> : null}
      </div>
      <div className="approval-prompt-actions">
        <button
          className="deny"
          disabled={pending || stalled}
          type="button"
          onClick={onDeny}
        >
          {pending ? (
            "提交中…"
          ) : (
            <>
              <XIcon size={14} />
              拒绝
            </>
          )}
        </button>
        {onAllowSession && (
          <button
            className="allow-session"
            disabled={pending || stalled}
            type="button"
            title={allowSessionLabel ? `本会话后续「${allowSessionLabel}」将自动放行` : "本会话后续同类操作自动放行"}
            onClick={onAllowSession}
          >
            本会话始终允许
          </button>
        )}
        <button
          className="allow"
          disabled={pending || stalled}
          type="button"
          onClick={onAllow}
        >
          {pending ? (
            "提交中…"
          ) : (
            <>
              <CheckIcon size={14} />
              允许执行
            </>
          )}
        </button>
      </div>
    </article>
  );
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function formatParamValue(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** Lists every field not already shown by the main content, so an input field is never silently dropped. */
function OtherParams({ record, exclude }: { record: Record<string, unknown>; exclude: string[] }) {
  const entries = Object.entries(record).filter(([key]) => !exclude.includes(key));
  if (entries.length === 0) return null;
  return (
    <div className="approval-other-params">
      <span className="approval-edit-label">其他参数</span>
      <ul>
        {entries.map(([key, value]) => (
          <li key={key}><code>{key}</code>：{formatParamValue(value)}</li>
        ))}
      </ul>
    </div>
  );
}

function editPair(oldString: unknown, newString: unknown, replaceAll: unknown, key: React.Key): ReactNode {
  return (
    <div className="approval-edit-pair" key={key}>
      <div>
        <span className="approval-edit-label">原内容</span>
        <pre>{typeof oldString === "string" ? oldString : ""}</pre>
      </div>
      <div>
        <span className="approval-edit-label">新内容</span>
        <pre>{typeof newString === "string" ? newString : ""}</pre>
      </div>
      {replaceAll === true ? <span className="approval-edit-flag">替换全部匹配</span> : null}
    </div>
  );
}

const EDIT_PAIR_KEYS = ["old_string", "new_string", "replace_all"];

function approvalInputBody(toolName: string | undefined, input: unknown): ReactNode | undefined {
  const record = asRecord(input);
  if (!record) return undefined;

  if (toolName === "Edit" && typeof record.file_path === "string") {
    return (
      <div className="approval-edit-body">
        <div className="approval-edit-path">{record.file_path}</div>
        {editPair(record.old_string, record.new_string, record.replace_all, "edit")}
        <OtherParams record={record} exclude={["file_path", ...EDIT_PAIR_KEYS]} />
      </div>
    );
  }

  if (toolName === "MultiEdit" && typeof record.file_path === "string" && Array.isArray(record.edits)) {
    return (
      <div className="approval-edit-body">
        <div className="approval-edit-path">{record.file_path}</div>
        {record.edits.map((edit, index) => {
          const item = asRecord(edit) ?? {};
          return (
            <div key={index}>
              {editPair(item.old_string, item.new_string, item.replace_all, "edit")}
              <OtherParams record={item} exclude={EDIT_PAIR_KEYS} />
            </div>
          );
        })}
        <OtherParams record={record} exclude={["file_path", "edits"]} />
      </div>
    );
  }

  if (toolName === "Write" && typeof record.file_path === "string") {
    return (
      <div className="approval-edit-body">
        <div className="approval-edit-path">{record.file_path}</div>
        <pre>{typeof record.content === "string" ? record.content : ""}</pre>
        <OtherParams record={record} exclude={["file_path", "content"]} />
      </div>
    );
  }

  if (typeof record.command === "string") {
    return (
      <div className="approval-edit-body">
        <pre className="approval-command">{record.command}</pre>
        <OtherParams record={record} exclude={["command"]} />
      </div>
    );
  }

  return <pre className="approval-json">{JSON.stringify(input, null, 2)}</pre>;
}
