import { useMemo, useState } from "react";
import { skillsCatalog, skillCategories } from "../../data/skillsCatalog";

export function SkillsCatalog({
  onClose,
  onAddSkill,
  existingIds
}: {
  onClose: () => void;
  onAddSkill: (id: string) => void;
  existingIds: string[];
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const added = useMemo(() => new Set(existingIds), [existingIds]);

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return skillsCatalog.filter((entry) => {
      if (category && entry.category !== category) return false;
      if (!normalized) return true;
      const haystack = [
        entry.name,
        entry.description,
        entry.category,
        entry.id,
        ...(entry.tags ?? [])
      ].join(" ").toLowerCase();
      return haystack.includes(normalized);
    });
  }, [query, category]);

  return (
    <div className="catalog-backdrop" role="presentation" onMouseDown={onClose}>
      <div
        aria-label="Skills 目录"
        className="catalog-modal"
        role="dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="catalog-modal-head">
          <div>
            <span>精选目录 · 示例推荐</span>
            <h3>Skills</h3>
            <small>常见 skill 标识参考，需本地已安装对应 skill 后才生效</small>
          </div>
          <button type="button" aria-label="关闭目录" onClick={onClose}>×</button>
        </header>

        <div className="catalog-toolbar">
          <input
            aria-label="搜索 Skills"
            className="catalog-search"
            placeholder="搜索 skill、分类或标签…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="catalog-chips">
            <button
              type="button"
              className={category === null ? "catalog-chip active" : "catalog-chip"}
              onClick={() => setCategory(null)}
            >
              全部
            </button>
            {skillCategories.map((item) => (
              <button
                key={item}
                type="button"
                className={category === item ? "catalog-chip active" : "catalog-chip"}
                onClick={() => setCategory(item)}
              >
                {item}
              </button>
            ))}
          </div>
        </div>

        <div className="catalog-grid">
          {filtered.length === 0 ? (
            <p className="empty-state">没有匹配的 skill。</p>
          ) : (
            filtered.map((entry) => {
              const isAdded = added.has(entry.id);
              return (
                <article className="catalog-card" key={entry.id}>
                  <div className="catalog-card-head">
                    <strong>{entry.name}</strong>
                    <span className="catalog-card-cat">{entry.category}</span>
                  </div>
                  <p className="catalog-card-desc">{entry.description}</p>
                  <code className="catalog-card-id">{entry.id}</code>
                  <div className="catalog-card-actions">
                    <button
                      type="button"
                      className="catalog-add-btn"
                      disabled={isAdded}
                      onClick={() => onAddSkill(entry.id)}
                    >
                      {isAdded ? "已添加" : "添加"}
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
