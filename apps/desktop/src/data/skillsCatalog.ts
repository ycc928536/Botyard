/**
 * Curated skills catalog (offline, built-in) — EXAMPLES / RECOMMENDED ONLY.
 *
 * NOTE: Claude Agent SDK skills are locally-installed skill directories
 * (e.g. under .claude/skills or provided by a plugin). There is no central
 * public "skills marketplace" API to query live, so this is a hand-picked
 * starter list of commonly-referenced skill identifiers. Adding an id here
 * only records it in your run settings — the actual skill must be installed
 * locally for the agent to use it.
 */

export type SkillsCatalogEntry = {
  id: string;
  name: string;
  description: string;
  category: string;
  tags?: string[];
};

export const skillsCatalog: SkillsCatalogEntry[] = [
  {
    id: "openai-docs",
    name: "OpenAI Docs",
    description: "查询 OpenAI 官方文档与 API 参考。",
    category: "文档",
    tags: ["docs", "llm"]
  },
  {
    id: "anthropic-docs",
    name: "Anthropic Docs",
    description: "查询 Claude / Anthropic 官方文档。",
    category: "文档",
    tags: ["docs", "claude"]
  },
  {
    id: "github",
    name: "GitHub",
    description: "基于仓库上下文的 GitHub 操作与知识检索。",
    category: "开发工具",
    tags: ["git", "repo"]
  },
  {
    id: "git",
    name: "Git",
    description: "高级 Git 工作流辅助（rebase、cherry-pick、bisect 等）。",
    category: "开发工具",
    tags: ["git", "vcs"]
  },
  {
    id: "browser:control",
    name: "Browser Control",
    description: "通过浏览器自动化访问与控制网页。",
    category: "浏览器",
    tags: ["browser", "web"]
  },
  {
    id: "web-fetch",
    name: "Web Fetch",
    description: "抓取并解析网页内容用于问答。",
    category: "浏览器",
    tags: ["web", "http"]
  },
  {
    id: "pdf",
    name: "PDF",
    description: "读取、提取与总结 PDF 文档内容。",
    category: "文档",
    tags: ["pdf", "file"]
  },
  {
    id: "docx",
    name: "Docx",
    description: "生成与编辑 Word (.docx) 文档。",
    category: "生产力",
    tags: ["office", "word"]
  },
  {
    id: "xlsx",
    name: "Excel",
    description: "读写与处理 Excel 表格数据。",
    category: "生产力",
    tags: ["office", "excel"]
  },
  {
    id: "sqlite",
    name: "SQLite",
    description: "在本地 SQLite 数据库上执行查询与分析。",
    category: "数据库",
    tags: ["sql", "database"]
  },
  {
    id: "postgres",
    name: "Postgres",
    description: "连接 Postgres 进行数据查询与建模。",
    category: "数据库",
    tags: ["sql", "database"]
  },
  {
    id: "slack",
    name: "Slack",
    description: "在 Slack 中检索与发送消息。",
    category: "通讯",
    tags: ["chat", "team"]
  },
  {
    id: "notion",
    name: "Notion",
    description: "读写 Notion 页面与数据库。",
    category: "生产力",
    tags: ["notes", "docs"]
  },
  {
    id: "memory",
    name: "Memory",
    description: "跨会话记忆与用户偏好管理。",
    category: "推理",
    tags: ["memory", "context"]
  },
  {
    id: "sequential-thinking",
    name: "Sequential Thinking",
    description: "分步推理与复杂问题拆解辅助。",
    category: "推理",
    tags: ["reasoning", "plan"]
  },
  {
    id: "refactor",
    name: "Refactor",
    description: "结构化代码重构与安全重构建议。",
    category: "开发工具",
    tags: ["code", "refactor"]
  }
];

export const skillCategories: string[] = Array.from(
  new Set(skillsCatalog.map((entry) => entry.category))
).sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
