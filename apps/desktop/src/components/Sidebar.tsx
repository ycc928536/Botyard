import { useState } from "react";
import type { Project } from "../types/app";
import { FolderIcon, GearIcon, PlusIcon, SparkleIcon, ChevronRightIcon } from "./Icons";

type SidebarProps = {
  activeProjectId: string;
  activeThreadId: string;
  isSettingsOpen: boolean;
  onNewThread: () => void;
  onOpenProject: () => void;
  onSelectProject: (projectId: string) => void;
  onToggleSettings: () => void;
  onSelectThread: (threadId: string) => void;
  projects: Project[];
};

export function Sidebar({
  activeProjectId,
  activeThreadId,
  isSettingsOpen,
  onNewThread,
  onOpenProject,
  onSelectProject,
  onToggleSettings,
  onSelectThread,
  projects,
}: SidebarProps) {
  // Track which projects are expanded — a Set so multiple can stay open at once
  const [expandedIds, setExpandedIds] = useState<Set<string>>(
    () => new Set(activeProjectId ? [activeProjectId] : [])
  );

  const handleToggleProject = (projectId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(projectId)) {
        next.delete(projectId);
      } else {
        next.add(projectId);
      }
      return next;
    });
    onSelectProject(projectId);
  };

  return (
    <aside className="sidebar" aria-label="Sessions">
      <div className="app-mark">
        <span aria-hidden="true"><SparkleIcon size={18} /></span>
        <div>
          <strong>Agent</strong>
          <small>Claude SDK</small>
        </div>
      </div>

      {/* Top action: open folder - subtle, not prominent */}
      <nav className="primary-nav">
        <button type="button" onClick={onOpenProject} className="open-folder-btn">
          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
            <FolderIcon size={14} />
            打开文件夹
          </span>
        </button>
      </nav>

      {/* Project list - each project is an expandable card */}
      <div className="project-list">
        <span className="section-label">Projects</span>
        {projects.map((project) => {
          const isActive = project.id === activeProjectId;
          // Expanded if in the set, or if it's the active project while the set is empty
          const isExpanded = expandedIds.has(project.id) || (expandedIds.size === 0 && isActive);

          return (
            <div
              className={`project-card ${isActive ? "active" : ""} ${isExpanded ? "expanded" : ""}`}
              key={project.id}
            >
              {/* Project header row - clickable to expand/select */}
              <button
                className="project-header"
                type="button"
                onClick={() => handleToggleProject(project.id)}
              >
                <span className={`project-chevron ${isExpanded ? "open" : ""}`}>
                  <ChevronRightIcon size={14} />
                </span>
                <span className="project-icon" aria-hidden="true">
                  <FolderIcon size={16} />
                </span>
                <div className="project-info">
                  <strong>{project.name}</strong>
                  <small title={project.path}>{project.path ?? "未绑定目录"}</small>
                </div>
              </button>

              {/* Expanded content: new thread + threads list */}
              {isExpanded && (
                <div className="project-threads">
                  {/* New conversation button inside this project */}
                  <button
                    className="new-thread-in-project"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!isActive) onSelectProject(project.id);
                      onNewThread();
                    }}
                    disabled={!project.path}
                    title={!project.path ? "请先为项目选择目录" : "新建对话"}
                  >
                    <PlusIcon size={14} />
                    <span>新对话</span>
                  </button>

                  {/* Thread list for this project */}
                  {project.threads.map((thread) => (
                    <button
                      className={`thread-row ${thread.id === activeThreadId ? "active" : ""}`}
                      key={thread.id}
                      type="button"
                      onClick={() => onSelectThread(thread.id)}
                    >
                      <span className="thread-title">{thread.title}</span>
                      <time>{thread.age}</time>
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <button
        aria-label="运行设置"
        className={`settings-row ${isSettingsOpen ? "active" : ""}`}
        type="button"
        onClick={onToggleSettings}
      >
        <span aria-hidden="true"><GearIcon size={16} /></span>
        <div>
          <strong>运行设置</strong>
          <small>模型 · 端点 · 权限</small>
        </div>
      </button>
    </aside>
  );
}
