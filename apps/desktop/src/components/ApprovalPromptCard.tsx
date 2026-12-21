import { CheckIcon, ShieldIcon, XIcon } from "./Icons";

export function ApprovalPromptCard({
  message,
  toolName,
  pending = false,
  stalled = false,
  error,
  onAllow,
  onDeny
}: {
  message: string;
  toolName?: string;
  pending?: boolean;
  /** The decision may already be on the sidecar; retrying could double-submit. */
  stalled?: boolean;
  error?: string;
  onAllow: () => void;
  onDeny: () => void;
}) {
  const title = toolName ? `Agent 想执行「${toolName}」` : "Agent 请求执行操作";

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
