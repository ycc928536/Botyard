import { useEffect, type KeyboardEvent, type ReactNode } from "react";
import type { PanelTab } from "../utils/panelTabs";
import { PANEL_LABELS } from "../utils/panelTabs";
import { ChevronRightIcon, XIcon } from "./Icons";
import { PaneDivider } from "./PaneDivider";
import "./rightPanel.css";

export function RightPanel({ tabs, tab, badges, title, hidden, onBack, onTab, onClose, children, persistent }: {
  tabs: PanelTab[]; tab: PanelTab; badges?: Partial<Record<PanelTab, number>>;
  title?: string;
  /** Stays mounted but visually and interactively hidden — used while a background terminal must keep running. */
  hidden?: boolean;
  onBack?: () => void; onTab: (tab: PanelTab) => void; onClose: () => void; children: ReactNode;
  /** Always rendered, even while hidden — e.g. terminal sessions that must never unmount. */
  persistent?: ReactNode;
}) {
  const current = tabs.includes(tab) ? tab : tabs[0];
  useEffect(() => {
    if (!hidden && title === undefined) {
      document.getElementById("panel-tab-" + current)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
  }, [current, hidden, title]);


  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const direction = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!direction) return;
    event.preventDefault();
    const next = tabs[(index + direction + tabs.length) % tabs.length]!;
    onTab(next);
    document.getElementById("panel-tab-" + next)?.focus();
  }

  return <aside className="right-panel" aria-label="右侧面板" hidden={hidden || undefined}>
    <PaneDivider side="right" />
    <div className="right-panel-bar">
      {title !== undefined ? <>
        <button type="button" className="right-panel-back" onClick={onBack}>
          <ChevronRightIcon size={15} style={{ transform: "rotate(180deg)" }} />返回
        </button>
        <strong className="right-panel-title">{title}</strong>
      </> : <div role="tablist" aria-label="右侧面板标签" className="right-panel-tabs">
        {tabs.map((key, index) => <button key={key} id={"panel-tab-" + key} type="button" role="tab"
          aria-selected={key === current} tabIndex={key === current ? 0 : -1}
          onClick={() => onTab(key)} onKeyDown={event => onTabKeyDown(event, index)}>
          {PANEL_LABELS[key]}
          {!!badges?.[key] && <b className="right-panel-badge"> {badges[key]}</b>}
        </button>)}
      </div>}
      <button type="button" aria-label="关闭右侧面板" className="right-panel-close" onClick={onClose}>
        <XIcon size={16} />
      </button>
    </div>
    <div className="right-panel-body" role="tabpanel" aria-labelledby={title !== undefined ? undefined : "panel-tab-" + current}>
      {children}
      {persistent}
    </div>
  </aside>;
}
