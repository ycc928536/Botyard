import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { useEscape } from "./useEscape";
import "./skillMarket.css";

/** The modal shell both confirmations share. Focus starts on, and stays near, the safe button. */
export function SkillDialog({ title, cancelRef, onCancel, children, footer }: {
  title: string;
  cancelRef: RefObject<HTMLButtonElement | null>;
  onCancel: () => void;
  children: ReactNode;
  footer: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    if (!element.open) element.showModal();
    cancelRef.current?.focus();
  }, [cancelRef]);
  // Caught on the window: a button that turns disabled drops focus outside the dialog.
  useEscape(onCancel);
  return (
    <dialog className="skill-dialog" ref={dialog} aria-label={title}
      onCancel={event => { event.preventDefault(); onCancel(); }} onKeyDown={event => event.stopPropagation()}>
      <header><strong>{title}</strong></header>
      <div className="skill-dialog-body">{children}</div>
      <footer>{footer}</footer>
    </dialog>
  );
}
