import { useEffect, useRef, useState, type ReactNode } from "react";
import type { PanelTab } from "../utils/panelTabs";
import { PANEL_LABELS } from "../utils/panelTabs";
import { ChevronRightIcon, MoreVerticalIcon, XIcon } from "./Icons";
import { PaneDivider } from "./PaneDivider";
import "./rightPanel.css";

export function RightPanel({
  tabs,
  tab,
  badges,
  title,
  backLabel,
  hidden,
  onBack,
  onTab,
  onClose,
  children,
  persistent
}: {
  tabs: PanelTab[];
  tab: PanelTab;
  badges?: Partial<Record<PanelTab, number>>;
  title?: string;
  backLabel?: string;
  /** Stays mounted but visually and interactively hidden — used while a background terminal must keep running. */
  hidden?: boolean;
  onBack?: () => void;
  onTab: (tab: PanelTab) => void;
  onClose: () => void;
  children: ReactNode;
  /** Always rendered, even while hidden — e.g. terminal sessions that must never unmount. */
  persistent?: ReactNode;
}) {
  const current = tabs.includes(tab) ? tab : tabs[0]!;
  const isOverview = title === undefined && current === "overview";
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  useEffect(() => {
    setMenuOpen(false);
  }, [current, title, hidden]);

  const handleBack = () => {
    if (title !== undefined && onBack) {
      onBack();
      return;
    }
    if (tabs.includes("overview")) {
      onTab("overview");
    } else if (onBack) {
      onBack();
    }
  };

  const showBack = !isOverview && (title !== undefined || tabs.includes("overview") || !!onBack);
  const headerTitle = title ?? PANEL_LABELS[current];
  const resolvedBackLabel = backLabel ?? (title !== undefined ? "返回" : "概览");
  const switchableTabs = tabs.filter(item => item !== "overview");

  return (
    <aside
      className={isOverview ? "right-panel is-popover" : "right-panel"}
      aria-label="右侧面板"
      hidden={hidden || undefined}
    >
      {!isOverview && <PaneDivider side="right" />}
      <div className={isOverview ? "right-panel-bar is-overview" : "right-panel-bar"}>
        {showBack ? (
          <>
            <button type="button" className="right-panel-back" onClick={handleBack}>
              <ChevronRightIcon size={15} style={{ transform: "rotate(180deg)" }} aria-hidden="true" />
              {resolvedBackLabel}
            </button>
            <strong className="right-panel-title">{headerTitle}</strong>
          </>
        ) : (
          <strong className="right-panel-title is-overview">{headerTitle}</strong>
        )}

        <div className="right-panel-actions" ref={menuRef}>
          {switchableTabs.length > 0 && (
            <button
              type="button"
              className="right-panel-menu-btn"
              aria-label="切换右侧视图"
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              title="切换视图"
              onClick={() => setMenuOpen(open => !open)}
            >
              <MoreVerticalIcon size={16} aria-hidden="true" />
            </button>
          )}
          <button type="button" aria-label="关闭右侧面板" className="right-panel-close" onClick={onClose}>
            <XIcon size={16} aria-hidden="true" />
          </button>
          {menuOpen && (
            <div role="menu" aria-label="右侧视图列表" className="right-panel-menu">
              {tabs.includes("overview") && (
                <button
                  type="button"
                  role="menuitem"
                  className={isOverview ? "active" : undefined}
                  onClick={() => { setMenuOpen(false); onTab("overview"); }}
                >
                  <span>概览</span>
                </button>
              )}
              {switchableTabs.map(key => (
                <button
                  key={key}
                  type="button"
                  role="menuitem"
                  className={!isOverview && title === undefined && key === current ? "active" : undefined}
                  onClick={() => { setMenuOpen(false); onTab(key); }}
                >
                  <span>{PANEL_LABELS[key]}</span>
                  {!!badges?.[key] && <b className="right-panel-badge">{badges[key]}</b>}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="right-panel-body">
        {children}
        {persistent}
      </div>
    </aside>
  );
}
