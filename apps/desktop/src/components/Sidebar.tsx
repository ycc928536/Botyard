import type { Project } from "../types/app";

type SidebarProps = {
  activeThreadId: string;
  onNewThread: () => void;
  onSelectThread: (threadId: string) => void;
  projects: Project[];
};

export function Sidebar({ activeThreadId, onNewThread, onSelectThread, projects }: SidebarProps) {
  return (
    <aside className="sidebar" aria-label="Projects and threads">
      <div className="traffic-lights" aria-hidden="true">
        <span className="red" />
        <span className="yellow" />
        <span className="green" />
      </div>

      <nav className="primary-nav">
        <button onClick={onNewThread}>新对话</button>
        <button className="search">搜索 <kbd>⌘G</kbd></button>
        <button>已安排</button>
        <button>插件</button>
      </nav>

      <div className="project-list">
        <span className="section-label">项目</span>
        {projects.map((project) => (
          <section className="project-group" key={project.id}>
            <div className="project-name">{project.name}</div>
            {project.threads.map((thread) => (
              <button
                className={`thread-row ${thread.id === activeThreadId ? "active" : ""}`}
                key={thread.id}
                onClick={() => onSelectThread(thread.id)}
              >
                <span>{thread.title}</span>
                <time>{thread.age}</time>
              </button>
            ))}
          </section>
        ))}
      </div>

      <div className="settings-row">
        <span>设</span>
        <div>
          <strong>设置</strong>
          <small>账户</small>
        </div>
      </div>
    </aside>
  );
}
