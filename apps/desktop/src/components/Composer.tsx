import type { FormEvent, KeyboardEvent } from "react";

type ComposerProps = {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
};

export function Composer({ value, onChange, onSubmit }: ComposerProps) {
  const canSubmit = value.trim().length > 0;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    onSubmit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSubmit) onSubmit();
  }

  return (
    <form className="composer" onSubmit={handleSubmit}>
      <textarea
        placeholder="要求后续变更"
        rows={2}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
      />
      <div className="composer-footer">
        <div className="composer-left">
          <button type="button">＋</button>
          <button type="button" className="approval-mode">替我审批⌄</button>
        </div>
        <div className="composer-right">
          <span className="model-dot" />
          <button type="button">5.5 高⌄</button>
          <button type="submit" className="send-button" disabled={!canSubmit} aria-label="Send message">↑</button>
        </div>
      </div>
    </form>
  );
}
