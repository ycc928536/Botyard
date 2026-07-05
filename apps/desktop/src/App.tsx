import { useState } from "react";

type Project = {
  name: string;
  threads: Array<{ title: string; age: string; active?: boolean }>;
};

const projects: Project[] = [
  {
    name: "claude_code_desktop",
    threads: [
      { title: "创建 Claude Code 客户端", age: "11 分", active: true },
      { title: "比较 Claude Code 和 Codex", age: "1 小时" },
      { title: "检查 Agent SDK 接入方式", age: "昨天" }
    ]
  },
  {
    name: "hdsb-dadi-front-ui",
    threads: [
      { title: "查找后台地址写死位置", age: "3 天" },
      { title: "新对话", age: "2 个月" }
    ]
  },
  {
    name: "walissh-client",
    threads: [{ title: "优化页面设计", age: "4 天" }]
  }
];

const transcript = [
  "验证中文文档及 pnpm 的依赖恢复，并让沙箱网络重试等待重试。我先把它停住，再用授权网络模式恢复一次，然后再跑 typecheck 和 dev server。",
  "根因是刚才新增/删除 workspace package 后 lockfile 状态变动，pnpm 想恢复依赖。我会用授权网络跑非冻结 install。",
  "依赖恢复好了。现在验证 MVP 的 TypeScript 编译。",
  "Typecheck 通过。现在启动 Vite dev server，让你先在浏览器里看 MVP。",
  "MVP 已经在 http://127.0.0.1:1420/ 跑起来了。接下来我会做一次本地 build/typecheck 级别验证，并提交这个可看版本。"
];

const changedFiles = [
  { path: "apps/desktop/src/App.tsx", plus: 214, minus: 72 },
  { path: "apps/desktop/src/styles.css", plus: 376, minus: 209 },
  { path: "src-tauri/tauri.conf.json", plus: 8, minus: 0 }
];

export function App() {
  const [approval, setApproval] = useState<"replace" | "approved" | "reverted">("replace");

  return (
    <div className="codex-window">
      <aside className="sidebar" aria-label="Projects and threads">
        <div className="traffic-lights" aria-hidden="true">
          <span className="red" />
          <span className="yellow" />
          <span className="green" />
        </div>

        <nav className="primary-nav">
          <button>新对话</button>
          <button className="search">搜索 <kbd>⌘G</kbd></button>
          <button>已安排</button>
          <button>插件</button>
        </nav>

        <div className="project-list">
          <span className="section-label">项目</span>
          {projects.map((project) => (
            <section className="project-group" key={project.name}>
              <div className="project-name">{project.name}</div>
              {project.threads.map((thread) => (
                <button className={`thread-row ${thread.active ? "active" : ""}`} key={thread.title}>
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

      <main className="thread-view">
        <header className="thread-topbar">
          <div className="title-cluster">
            <span className="doc-icon">▣</span>
            <strong>创建 Claude Code 客户端</strong>
            <button aria-label="More actions">•••</button>
          </div>
          <div className="top-actions">
            <button className="location-button">打开位置⌄</button>
            <button aria-label="View options">☷</button>
            <button aria-label="Minimize panel">▭</button>
          </div>
        </header>

        <section className="conversation" aria-label="Conversation">
          {transcript.map((line) => (
            <p key={line}>{line}</p>
          ))}

          <article className="diff-card">
            <header>
              <div className="diff-title">
                <span className="file-icon">⊞</span>
                <div>
                  <strong>已编辑 3 个文件</strong>
                  <small><span className="plus">+598</span> <span className="minus">-281</span></small>
                </div>
              </div>
              <div className="diff-actions">
                <button onClick={() => setApproval("reverted")}>撤销 ↶</button>
                <button className="review" onClick={() => setApproval("approved")}>审核</button>
              </div>
            </header>

            <div className="file-list">
              {changedFiles.map((file) => (
                <div className="file-row" key={file.path}>
                  <span>{file.path}</span>
                  <small><span className="plus">+{file.plus}</span> <span className="minus">-{file.minus}</span></small>
                </div>
              ))}
            </div>

            <button className="show-more">再显示 3 个文件⌄</button>
            {approval !== "replace" ? (
              <div className={`approval-state ${approval}`}>
                {approval === "approved" ? "已标记为审核通过" : "已撤销这组变更"}
              </div>
            ) : null}
          </article>

          <div className="message-tools">
            <button aria-label="Copy">▢</button>
            <button aria-label="Open externally">↗</button>
          </div>
        </section>

        <form className="composer">
          <textarea placeholder="要求后续变更" rows={2} />
          <div className="composer-footer">
            <div className="composer-left">
              <button type="button">＋</button>
              <button type="button" className="approval-mode">替我审批⌄</button>
            </div>
            <div className="composer-right">
              <span className="model-dot" />
              <button type="button">5.5 高⌄</button>
              <button type="button" className="send-button">↑</button>
            </div>
          </div>
        </form>
      </main>
    </div>
  );
}
