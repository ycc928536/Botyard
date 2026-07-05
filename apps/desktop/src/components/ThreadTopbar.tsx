export function ThreadTopbar({ title }: { title: string }) {
  return (
    <header className="thread-topbar">
      <div className="title-cluster">
        <span className="doc-icon">▣</span>
        <strong>{title}</strong>
        <button aria-label="More actions">•••</button>
      </div>
      <div className="top-actions">
        <button className="location-button">打开位置⌄</button>
        <button aria-label="View options">☷</button>
        <button aria-label="Minimize panel">▭</button>
      </div>
    </header>
  );
}
